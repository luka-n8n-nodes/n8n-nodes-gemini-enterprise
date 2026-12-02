import {
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type IHttpRequestOptions,
	type ILoadOptionsFunctions,
} from 'n8n-workflow';

import type {
	AgentView,
	GeminiEnterpriseCredentials,
	StreamAssistRequestBody,
} from '../helpers/interfaces';

export type AuthType = 'oAuth2' | 'serviceAccount';

export function getCredentialName(authType: AuthType): string {
	return authType === 'serviceAccount'
		? 'geminiEnterpriseServiceAccountApi'
		: 'geminiEnterpriseOAuth2Api';
}

export function getDiscoveryEngineHost(location: string): string {
	const loc = (location || 'global').trim() || 'global';
	return `https://${loc}-discoveryengine.googleapis.com`;
}

export async function getAuthContext(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	itemIndex = 0,
): Promise<{
	credentialName: string;
	credentials: GeminiEnterpriseCredentials;
	host: string;
	apiVersion: string;
	location: string;
	projectId: string;
	engineId: string;
	assistantId: string;
}> {
	const authType = this.getNodeParameter('authentication', itemIndex, 'oAuth2') as AuthType;
	const credentialName = getCredentialName(authType);
	const credentials = (await this.getCredentials(credentialName)) as unknown as GeminiEnterpriseCredentials;

	const location = (credentials.location || 'global').trim();
	const projectId = (credentials.projectId || '').trim();
	const engineId = (credentials.engineId || '').trim();
	const assistantId = 'default_assistant';
	const apiVersion = 'v1';

	return {
		credentialName,
		credentials,
		host: getDiscoveryEngineHost(location),
		apiVersion,
		location,
		projectId,
		engineId,
		assistantId,
	};
}

export async function discoveryEngineRequest<T = unknown>(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	options: {
		method: IHttpRequestMethods;
		path: string;
		body?: IDataObject | Buffer;
		qs?: IDataObject;
		headers?: IDataObject;
		itemIndex?: number;
		apiVersionOverride?: string;
		timeoutMs?: number;
		encoding?: 'arraybuffer' | 'text' | 'json';
		returnFullResponse?: boolean;
	},
): Promise<T> {
	const ctx = await getAuthContext.call(this, options.itemIndex ?? 0);
	const apiVersion = options.apiVersionOverride ?? ctx.apiVersion;

	const url = `${ctx.host}/${apiVersion}/${options.path.replace(/^\/+/, '')}`;
	const isBinaryBody = Buffer.isBuffer(options.body);
	const jsonBody = options.body && !isBinaryBody ? (options.body as IDataObject) : undefined;
	const logBody = jsonBody
		? {
				...jsonBody,
				...(typeof jsonBody.fileContents === 'string'
					? { fileContents: `<base64 len=${jsonBody.fileContents.length}>` }
					: {}),
				...(jsonBody.query &&
				typeof jsonBody.query === 'object' &&
				Array.isArray((jsonBody.query as IDataObject).parts)
					? {
							query: {
								...(jsonBody.query as IDataObject),
								parts: ((jsonBody.query as IDataObject).parts as IDataObject[]).map((p) =>
									typeof p.data === 'string'
										? { ...p, data: `<base64 len=${p.data.length}>` }
										: p,
								),
							},
						}
					: {}),
			}
		: isBinaryBody
			? `<Buffer len=${(options.body as Buffer).length}>`
			: undefined;
	console.log(
		'[GeminiEnterprise] Request:',
		options.method,
		url,
		typeof logBody === 'string' ? logBody : logBody ? JSON.stringify(logBody) : '',
	);

	const requestOptions: IHttpRequestOptions = {
		method: options.method,
		url,
		headers: {
			'x-goog-user-project': ctx.projectId,
			...options.headers,
		},
		body: options.body,
		qs: options.qs,
		timeout: options.timeoutMs,
		json: !isBinaryBody && options.encoding !== 'arraybuffer' && options.encoding !== 'text',
		encoding: options.encoding,
		returnFullResponse: options.returnFullResponse,
	};

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			ctx.credentialName,
			requestOptions,
		)) as T;
	} catch (error) {
		const errObj = error as {
			message?: string;
			description?: string;
			context?: { data?: unknown };
			cause?: { response?: { data?: unknown } };
		};
		const detailData = errObj.context?.data ?? errObj.cause?.response?.data;
		console.error(
			'[GeminiEnterprise] Error:',
			options.method,
			url,
			errObj.message || String(error),
			errObj.description ? `| ${errObj.description}` : '',
			detailData ? `| ${typeof detailData === 'string' ? detailData : JSON.stringify(detailData)}` : '',
		);
		throw error;
	}
}

/**
 * Creates a fresh Discovery Engine session and returns its resource name.
 */
export async function createSessionRequest(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<string> {
	const ctx = await getAuthContext.call(this, itemIndex);
	const path = `projects/${ctx.projectId}/locations/${ctx.location}/collections/default_collection/engines/${ctx.engineId}/sessions`;
	const response = (await discoveryEngineRequest.call(this, {
		method: 'POST',
		path,
		apiVersionOverride: 'v1alpha',
		body: {
			displayName: 'n8n-session',
		},
		itemIndex,
	})) as { name?: string; sessionInfo?: { session?: string } };
	const sessionName = response.name ?? response.sessionInfo?.session ?? '';
	if (!sessionName) {
		throw new Error(`Failed to create Gemini Enterprise session: ${JSON.stringify(response)}`);
	}
	return sessionName;
}

/**
 * Uploads a context file to a Discovery Engine session (`-` creates a fresh session first).
 */
export async function addContextFileRequest(
	this: IExecuteFunctions,
	itemIndex: number,
	sessionResourceOrDash: string,
	file: {
		fileName: string;
		mimeType?: string;
		fileContentsBase64: string;
	},
): Promise<{ fileId: string; session?: string }> {
	const ctx = await getAuthContext.call(this, itemIndex);
	let sessionPath: string;
	if (sessionResourceOrDash === '-') {
		sessionPath = await createSessionRequest.call(this, itemIndex);
	} else if (sessionResourceOrDash.includes('/')) {
		sessionPath = sessionResourceOrDash.replace(/^\/+/, '');
	} else {
		sessionPath = `projects/${ctx.projectId}/locations/${ctx.location}/collections/default_collection/engines/${ctx.engineId}/sessions/${sessionResourceOrDash}`;
	}

	const path = `${sessionPath}:addContextFile`;
	const body: IDataObject = {
		fileName: file.fileName,
		...(file.mimeType ? { mimeType: file.mimeType } : {}),
		fileContents: file.fileContentsBase64,
	};

	const response = (await discoveryEngineRequest.call(this, {
		method: 'POST',
		path,
		apiVersionOverride: 'v1alpha',
		body,
		itemIndex,
	})) as {
		fileId?: string;
		session?: string;
		sessionInfo?: { session?: string };
	};

	return {
		fileId: response.fileId ?? '',
		session: response.sessionInfo?.session ?? response.session ?? sessionPath,
	};
}

/**
 * Executes a `:streamAssist` request (stateless new session per item unless internally chained).
 */
export async function streamAssistRequest(
	this: IExecuteFunctions,
	itemIndex: number,
	body: StreamAssistRequestBody,
	options?: {
		timeoutMs?: number;
	},
): Promise<unknown> {
	const ctx = await getAuthContext.call(this, itemIndex);
	const sessionProjectMatch = body.session?.match(/^projects\/([^/]+)\//);
	const effectiveProject = sessionProjectMatch?.[1] || ctx.projectId;
	const path = `projects/${effectiveProject}/locations/${ctx.location}/collections/default_collection/engines/${ctx.engineId}/assistants/${ctx.assistantId}:streamAssist`;

	let requestBody = body;
	if (!requestBody.generationSpec?.modelId) {
		const modelId = (
			this.getNodeParameter('options.modelId', itemIndex, '') as string
		).trim();
		if (modelId && modelId.toLowerCase() !== 'auto') {
			requestBody = {
				...requestBody,
				generationSpec: {
					...requestBody.generationSpec,
					modelId,
				},
			};
		}
	}

	const hasFileIds = Boolean(requestBody.fileIds?.length);
	const userTimeoutMs = this.getNodeParameter('options.timeout', itemIndex, 0) as number;
	const effectiveTimeoutMs = userTimeoutMs > 0 ? userTimeoutMs : options?.timeoutMs;

	return discoveryEngineRequest.call(this, {
		method: 'POST',
		path,
		body: requestBody,
		apiVersionOverride: hasFileIds ? 'v1alpha' : undefined,
		itemIndex,
		timeoutMs: effectiveTimeoutMs,
	});
}

/**
 * Downloads a generated file from the session that created it using `v1alpha` and `alt=media`.
 */
export async function downloadSessionFile(
	this: IExecuteFunctions,
	itemIndex: number,
	sessionResourceName: string,
	fileId: string,
	fallbackMimeType?: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
	const response = (await discoveryEngineRequest.call(this, {
		method: 'GET',
		path: `${sessionResourceName}:downloadFile`,
		qs: { fileId, alt: 'media' },
		apiVersionOverride: 'v1alpha',
		encoding: 'arraybuffer',
		returnFullResponse: true,
		itemIndex,
	})) as { body: ArrayBuffer | Buffer; headers?: IDataObject };

	const rawContentType = response.headers?.['content-type'] as string | undefined;
	const mimeType = rawContentType?.split(';')[0].trim() || fallbackMimeType || 'application/octet-stream';
	const buffer = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
	return { buffer, mimeType };
}

/**
 * Lists available agents (including LOW_CODE no-code agents) via `v1alpha` `:listAvailableAgentViews`.
 */
export async function listAgentsRequest(
	this: ILoadOptionsFunctions,
): Promise<{ agentViews: AgentView[] }> {
	const ctx = await getAuthContext.call(this, 0);
	const path = `projects/${ctx.projectId}/locations/${ctx.location}/collections/default_collection/engines/${ctx.engineId}/assistants/${ctx.assistantId}:listAvailableAgentViews`;

	const response = (await discoveryEngineRequest.call(this, {
		method: 'POST',
		path,
		apiVersionOverride: 'v1alpha',
		itemIndex: 0,
	})) as { agentViews?: AgentView[] };

	return {
		agentViews: response.agentViews ?? [],
	};
}
