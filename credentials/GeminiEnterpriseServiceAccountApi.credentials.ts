import { createSign } from 'node:crypto';
import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DEFAULT_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const TOKEN_REQUEST_TIMEOUT_MS = 30_000;

function base64UrlEncode(input: string | Buffer): string {
	return Buffer.from(input)
		.toString('base64')
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

/**
 * Signs a RS256 JWT assertion using Node's built-in crypto module so the
 * credential has no external runtime dependencies.
 */
export function createServiceAccountJwt(params: {
	email: string;
	privateKey: string;
	scopes: string;
	delegatedEmail?: string;
	nowSeconds?: number;
}): string {
	const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
	const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
	const payload = base64UrlEncode(
		JSON.stringify({
			iss: params.email,
			sub: params.delegatedEmail || params.email,
			scope: params.scopes,
			aud: TOKEN_ENDPOINT,
			iat: now,
			exp: now + 3600,
		}),
	);

	const signingInput = `${header}.${payload}`;
	const signer = createSign('RSA-SHA256');
	signer.update(signingInput);
	signer.end();
	const signature = base64UrlEncode(signer.sign(params.privateKey));
	return `${signingInput}.${signature}`;
}

export class GeminiEnterpriseServiceAccountApi implements ICredentialType {
	name = 'geminiEnterpriseServiceAccountApi';

	displayName = 'Gemini Enterprise Service Account API';

	documentationUrl = 'https://cloud.google.com/gemini/enterprise/docs';

	icon: Icon = 'file:icons/geminiEnterprise.svg';

	properties: INodeProperties[] = [
		{
			displayName: 'Project ID',
			name: 'projectId',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'my-gcp-project-id',
			description: 'The Google Cloud Project ID hosting your Gemini Enterprise app',
		},
		{
			displayName: 'Location',
			name: 'location',
			type: 'options',
			options: [
				{ name: 'Global (global)', value: 'global' },
				{ name: 'US (us)', value: 'us' },
				{ name: 'EU (eu)', value: 'eu' },
			],
			default: 'global',
			description: 'The multi-region location of your Gemini Enterprise app',
		},
		{
			displayName: 'App / Engine ID',
			name: 'engineId',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'my-gemini-enterprise-app_1234567890',
			description: 'The Discovery Engine / Gemini Enterprise App ID',
		},
		{
			displayName: 'Service Account Email',
			name: 'email',
			type: 'string',
			placeholder: 'service-account@project.iam.gserviceaccount.com',
			default: '',
			required: true,
			description: 'The client_email from your Google Cloud Service Account JSON key file',
		},
		{
			displayName: 'Private Key',
			name: 'privateKey',
			type: 'string',
			default: '',
			required: true,
			placeholder: '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n',
			description: 'The private_key from your Google Cloud Service Account JSON key file',
			typeOptions: {
				password: true,
			},
		},
		{
			displayName: 'Impersonate a User',
			name: 'impersonate',
			type: 'boolean',
			default: false,
			description: 'Whether to use domain-wide delegation to act on behalf of a workspace user',
		},
		{
			displayName: 'Delegated User Email',
			name: 'delegatedEmail',
			type: 'string',
			default: '',
			placeholder: 'user@company.com',
			displayOptions: {
				show: {
					impersonate: [true],
				},
			},
			description: 'Email address of the user to impersonate',
		},
		{
			displayName: 'Scope(s)',
			name: 'scopes',
			type: 'string',
			default: DEFAULT_SCOPE,
			description: 'Space- or comma-separated OAuth2 scopes for the service account token',
		},
	];

	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const email = ((credentials.email as string) || '').trim();
		const privateKey = ((credentials.privateKey as string) || '').replace(/\\n/g, '\n').trim();
		const delegatedEmail = credentials.impersonate
			? ((credentials.delegatedEmail as string) || '').trim()
			: undefined;
		const rawScopes = ((credentials.scopes as string) || DEFAULT_SCOPE).trim();
		const scopes = rawScopes
			.split(/[,\s\n]+/)
			.filter(Boolean)
			.join(' ');

		const assertion = createServiceAccountJwt({
			email,
			privateKey,
			scopes: scopes || DEFAULT_SCOPE,
			delegatedEmail,
		});

		const tokenResponse = await fetch(TOKEN_ENDPOINT, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion,
			}).toString(),
			signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
		});

		if (!tokenResponse.ok) {
			const errorText = await tokenResponse.text();
			throw new Error(`Google Service Account token exchange failed (${tokenResponse.status}): ${errorText}`);
		}

		const { access_token } = (await tokenResponse.json()) as { access_token: string };
		const projectId = ((credentials.projectId as string) || '').trim();

		return {
			...requestOptions,
			headers: {
				...requestOptions.headers,
				Authorization: `Bearer ${access_token}`,
				...(projectId ? { 'x-goog-user-project': projectId } : {}),
			},
		};
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.location === "global" ? "https://discoveryengine.googleapis.com" : "https://" + $credentials.location + "-discoveryengine.googleapis.com"}}',
			url: '=/v1alpha/projects/{{$credentials.projectId}}/locations/{{$credentials.location}}/collections/default_collection/engines/{{$credentials.engineId}}/assistants/default_assistant:listAvailableAgentViews',
			method: 'POST',
		},
	};
}
