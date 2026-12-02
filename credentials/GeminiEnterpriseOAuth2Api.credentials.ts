import type {
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

const defaultScopes = ['https://www.googleapis.com/auth/cloud-platform'];

export class GeminiEnterpriseOAuth2Api implements ICredentialType {
	name = 'geminiEnterpriseOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Gemini Enterprise OAuth2 API';

	documentationUrl = 'https://cloud.google.com/gemini/enterprise/docs';

	icon: Icon = 'file:icons/geminiEnterprise.svg';

	properties: INodeProperties[] = [
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'authorizationCode',
		},
		{
			displayName: 'Authorization URL',
			name: 'authUrl',
			type: 'hidden',
			default: 'https://accounts.google.com/o/oauth2/v2/auth',
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: 'https://oauth2.googleapis.com/token',
		},
		{
			displayName: 'Auth URI Query Parameters',
			name: 'authQueryParameters',
			type: 'hidden',
			default: 'access_type=offline&prompt=consent',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'body',
		},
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
			displayName: 'Custom Scopes',
			name: 'customScopes',
			type: 'boolean',
			default: false,
			description: 'Whether to define custom OAuth2 scopes instead of the default cloud-platform scope',
		},
		{
			displayName:
				'The default scopes needed for Gemini Enterprise are already set. Changing them may cause requests to fail.',
			name: 'customScopesNotice',
			type: 'notice',
			default: '',
			displayOptions: {
				show: {
					customScopes: [true],
				},
			},
		},
		{
			displayName: 'Enabled Scopes',
			name: 'enabledScopes',
			type: 'string',
			displayOptions: {
				show: {
					customScopes: [true],
				},
			},
			default: defaultScopes.join(' '),
			description: 'Space-separated OAuth2 scopes to request',
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default:
				'={{$self["customScopes"] ? $self["enabledScopes"] : "' +
				defaultScopes.join(' ') +
				'"}}',
		},
	];

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.location === "global" ? "https://discoveryengine.googleapis.com" : "https://" + $credentials.location + "-discoveryengine.googleapis.com"}}',
			url: '=/v1alpha/projects/{{$credentials.projectId}}/locations/{{$credentials.location}}/collections/default_collection/engines/{{$credentials.engineId}}/assistants/default_assistant:listAvailableAgentViews',
			method: 'POST',
			headers: {
				'x-goog-user-project': '={{$credentials.projectId}}',
			},
		},
	};
}
