import { generateKeyPairSync, createVerify } from 'node:crypto';
import type { IExecuteFunctions, ILoadOptionsFunctions, INode } from 'n8n-workflow';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeminiEnterpriseOAuth2Api } from '../credentials/GeminiEnterpriseOAuth2Api.credentials';
import {
	GeminiEnterpriseServiceAccountApi,
	createServiceAccountJwt,
} from '../credentials/GeminiEnterpriseServiceAccountApi.credentials';
import { GeminiEnterprise } from '../nodes/GeminiEnterprise/GeminiEnterprise.node';
import {
	parseStreamAssistResponse,
	resolveOutputFileName,
} from '../nodes/GeminiEnterprise/helpers/utils';
import { normalizeContextFileMimeType } from '../nodes/GeminiEnterprise/helpers/contextFiles';
import { getDiscoveryEngineHost } from '../nodes/GeminiEnterprise/transport';

const mockNode: INode = {
	id: 'node-1',
	name: 'Gemini Enterprise',
	type: 'n8n-nodes-gemini-enterprise.geminiEnterprise',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function createExecuteContext(
	params: Record<string, unknown>,
	options?: {
		itemCount?: number;
		httpRequestWithAuthentication?: ReturnType<typeof vi.fn>;
		prepareBinaryData?: ReturnType<typeof vi.fn>;
		assertBinaryData?: ReturnType<typeof vi.fn>;
		getBinaryDataBuffer?: ReturnType<typeof vi.fn>;
	},
) {
	const itemCount = options?.itemCount ?? 1;
	const httpRequestWithAuthentication =
		options?.httpRequestWithAuthentication ?? vi.fn().mockResolvedValue([]);
	const prepareBinaryData =
		options?.prepareBinaryData ??
		vi.fn().mockImplementation(async (buf: Buffer, fileName: string, mimeType: string) => ({
			data: buf.toString('base64'),
			fileName,
			mimeType,
			fileSize: `${buf.length} B`,
		}));
	const assertBinaryData =
		options?.assertBinaryData ??
		vi.fn().mockReturnValue({ fileName: 'ref.pdf', mimeType: 'application/pdf' });
	const getBinaryDataBuffer =
		options?.getBinaryDataBuffer ?? vi.fn().mockResolvedValue(Buffer.from('pdf-bytes'));

	const ctx = {
		getInputData: () => Array.from({ length: itemCount }, () => ({ json: {} })),
		getNode: () => mockNode,
		continueOnFail: () => false,
		getNodeParameter: (name: string, _index?: number, fallback?: unknown) => {
			if (name in params) return params[name];
			return fallback;
		},
		getCredentials: vi.fn().mockResolvedValue({
			projectId: 'test-project',
			location: 'global',
			engineId: 'test-engine',
			assistantId: 'default_assistant',
			apiVersion: 'v1',
		}),
		helpers: {
			httpRequestWithAuthentication,
			prepareBinaryData,
			assertBinaryData,
			getBinaryDataBuffer,
		},
	} as unknown as IExecuteFunctions;

	return { ctx, httpRequestWithAuthentication, prepareBinaryData };
}

describe('GeminiEnterprise Credentials', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('defines OAuth2 credential with cloud-platform scope and test request', () => {
		const cred = new GeminiEnterpriseOAuth2Api();
		expect(cred.name).toBe('geminiEnterpriseOAuth2Api');
		expect(cred.extends).toContain('oAuth2Api');
		expect(cred.test.request.method).toBe('POST');
		expect(cred.test.request.url).toContain(':listAvailableAgentViews');
	});

	it('signs a valid RS256 JWT and exchanges it for an access token', async () => {
		const { privateKey, publicKey } = generateKeyPairSync('rsa', {
			modulusLength: 2048,
			publicKeyEncoding: { type: 'spki', format: 'pem' },
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
		});

		const jwt = createServiceAccountJwt({
			email: 'sa@test-project.iam.gserviceaccount.com',
			privateKey,
			scopes: 'https://www.googleapis.com/auth/cloud-platform',
			nowSeconds: 1_700_000_000,
		});

		const [headerB64, payloadB64, sigB64] = jwt.split('.');
		const verifier = createVerify('RSA-SHA256');
		verifier.update(`${headerB64}.${payloadB64}`);
		verifier.end();
		expect(verifier.verify(publicKey, Buffer.from(sigB64, 'base64url'))).toBe(true);

		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ access_token: 'mock-sa-token' }),
		});
		vi.stubGlobal('fetch', fetchMock);

		const cred = new GeminiEnterpriseServiceAccountApi();
		const authed = await cred.authenticate(
			{
				projectId: 'test-project',
				email: 'sa@test-project.iam.gserviceaccount.com',
				privateKey,
				scopes: 'https://www.googleapis.com/auth/cloud-platform',
			},
			{ url: 'https://discoveryengine.googleapis.com/v1alpha/test', headers: {} },
		);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(authed.headers).toMatchObject({
			Authorization: 'Bearer mock-sa-token',
			'x-goog-user-project': 'test-project',
		});
	});
});

describe('GeminiEnterprise Helpers', () => {
	it('computes regional Discovery Engine hosts', () => {
		expect(getDiscoveryEngineHost('global')).toBe('https://global-discoveryengine.googleapis.com');
		expect(getDiscoveryEngineHost('us')).toBe('https://us-discoveryengine.googleapis.com');
		expect(getDiscoveryEngineHost('eu')).toBe('https://eu-discoveryengine.googleapis.com');
	});

	it('parses streamAssist chunks, thoughts, research plan, references, and files', () => {
		const parsed = parseStreamAssistResponse([
			{
				sessionInfo: {
					session: 'projects/p/locations/global/collections/default_collection/engines/e/sessions/s1',
					queryId: 'q1',
					turnId: 't1',
				},
				answer: {
					state: 'IN_PROGRESS',
					replies: [
						{
							groundedContent: {
								content: { role: 'model', text: 'Thinking...', thought: true },
							},
						},
						{
							groundedContent: {
								content: { role: 'model', text: '1. Search docs\n2. Synthesize' },
								contentMetadata: { contentKind: 'RESEARCH_PLAN' },
							},
						},
					],
				},
			},
			{
				assistToken: 'tok-123',
				answer: {
					state: 'SUCCEEDED',
					replies: [
						{
							groundedContent: {
								content: {
									role: 'model',
									text: 'Final answer.',
									file: { fileId: 'file-1', mimeType: 'image/png' },
								},
								textGroundingMetadata: {
									references: [
										{ documentMetadata: { title: 'Doc A', uri: 'https://example.com/a' } },
									],
								},
							},
						},
					],
				},
			},
		]);

		expect(parsed.text).toBe('Final answer.');
		expect(parsed.thoughts).toBe('Thinking...');
		expect(parsed.researchPlan).toBe('1. Search docs\n2. Synthesize');
		expect(parsed.state).toBe('SUCCEEDED');
		expect(parsed.files).toEqual([{ fileId: 'file-1', mimeType: 'image/png' }]);
		expect(parsed.references).toHaveLength(1);
	});

	it('ignores application/json+suggestions inlineData payloads', () => {
		const parsed = parseStreamAssistResponse([
			{
				answer: {
					state: 'SUCCEEDED',
					replies: [
						{
							groundedContent: {
								content: { role: 'model', text: 'Here is the answer.' },
							},
						},
						{
							groundedContent: {
								content: {
									role: 'model',
									inlineData: {
										mimeType: 'application/json+suggestions',
										data: Buffer.from('{"suggestions":[]}').toString('base64'),
									},
								},
							},
						},
					],
				},
			},
		]);

		expect(parsed.text).toBe('Here is the answer.');
		expect(parsed.inlineMedia).toEqual([]);
	});

	it('resolves custom output filenames with or without extension', () => {
		expect(resolveOutputFileName('custom.png', 'image/png', 'default', 'png')).toBe('custom.png');
		expect(resolveOutputFileName('custom', 'image/png', 'default', 'png')).toBe('custom.png');
		expect(resolveOutputFileName('', 'image/png', 'default', 'png')).toBe('default.png');
	});

	it('normalizes markdown and charset-suffixed MIME types for addContextFile', () => {
		expect(
			normalizeContextFileMimeType('text/markdown; charset=utf-8', 'deep-research-report.md'),
		).toBe('text/plain');
		expect(normalizeContextFileMimeType('text/plain; charset=utf-8', 'notes.txt')).toBe(
			'text/plain',
		);
		expect(normalizeContextFileMimeType('application/octet-stream', 'summary.md')).toBe(
			'text/plain',
		);
		expect(normalizeContextFileMimeType('image/png', 'photo.png')).toBe('image/png');
	});
});

describe('GeminiEnterprise Node Operations', () => {
	it('executes chat:ask in default mode with session and without thoughts in output', async () => {
		const httpMock = vi.fn().mockResolvedValue([
			{
				sessionInfo: { session: 'projects/p/sessions/s1' },
				answer: {
					state: 'SUCCEEDED',
					replies: [
						{ groundedContent: { content: { role: 'model', text: 'Internal thought', thought: true } } },
						{ groundedContent: { content: { role: 'model', text: 'Hello from Gemini Enterprise' } } },
					],
				},
			},
		]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'What is our policy?',
				'options.timeout': 45_000,
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(result[0][0].json).toEqual({
			text: 'Hello from Gemini Enterprise',
		});

		const { ctx: fullCtx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'What is our policy?',
				'options.timeout': 45_000,
				'options.returnFullResponse': true,
			},
			{ httpRequestWithAuthentication: httpMock },
		);
		const fullResult = await node.execute.call(fullCtx);
		expect(fullResult[0][0].json).toEqual({
			status: 'SUCCEEDED',
			session: 'projects/p/sessions/s1',
			text: 'Hello from Gemini Enterprise',
			references: [],
		});
		const req = httpMock.mock.calls[0][1];
		expect(req.url).toContain(':streamAssist');
		expect(req.timeout).toBe(45_000);
		expect(req.body.toolsSpec).toEqual({ webGroundingSpec: {} });
	});

	it('executes chat:ask in custom agent mode, uploads input file, and supports listAvailableAgentViews', async () => {
		const uploadSession =
			'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/up-1';
		const httpMock = vi
			.fn()
			.mockResolvedValueOnce({ name: uploadSession })
			.mockResolvedValueOnce({
				fileId: 'ctx-file-1',
				session: uploadSession,
			})
			.mockResolvedValueOnce([
				{
					answer: {
						state: 'SUCCEEDED',
						replies: [{ groundedContent: { content: { role: 'model', text: 'Analyzed PDF.' } } }],
					},
				},
			]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'custom',
				agentId: 'nocode-agent-42',
				prompt: 'Summarize this PDF',
				'options.inputBinaryProperty': 'data',
				'options.downloadFiles': false,
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(httpMock).toHaveBeenCalledTimes(3);
		expect(httpMock.mock.calls[0][1].url).toContain('/sessions');
		expect(httpMock.mock.calls[1][1].url).toContain('/v1alpha/');
		expect(httpMock.mock.calls[1][1].url).toContain(':addContextFile');
		expect(httpMock.mock.calls[1][1].body).toEqual({
			fileName: 'ref.pdf',
			mimeType: 'application/pdf',
			fileContents: Buffer.from('pdf-bytes').toString('base64'),
		});
		expect(httpMock.mock.calls[2][1].url).toContain('/v1alpha/');
		expect(httpMock.mock.calls[2][1].body).toMatchObject({
			query: { text: 'Summarize this PDF' },
			session: uploadSession,
			fileIds: ['ctx-file-1'],
			agentsSpec: { agentSpecs: [{ agentId: 'nocode-agent-42' }] },
		});
		expect(result[0][0].json.text).toBe('Analyzed PDF.');

		const listHttpMock = vi.fn().mockResolvedValue({
			agentViews: [
				{
					name: 'projects/p/locations/global/collections/default_collection/engines/e/assistants/default_assistant/agents/agent-1',
					displayName: 'Onboarding Agent',
					agentType: 'LOW_CODE',
				},
			],
		});

		const loadCtx = {
			getNodeParameter: () => 'oAuth2',
			getCredentials: async () => ({
				projectId: 'test-project',
				location: 'global',
				engineId: 'test-engine',
				assistantId: 'default_assistant',
				apiVersion: 'v1',
			}),
			helpers: { httpRequestWithAuthentication: listHttpMock },
		} as unknown as ILoadOptionsFunctions;

		const list = await node.methods.listSearch.searchAgents.call(loadCtx, 'onboard');
		expect(list.results).toEqual([
			{ name: 'Onboarding Agent (agent-1) [LOW_CODE]', value: 'agent-1' },
		]);
	});

	it('processes multiple input items concurrently in batches', async () => {
		const httpMock = vi.fn().mockResolvedValue([
			{
				answer: {
					state: 'SUCCEEDED',
					replies: [{ groundedContent: { content: { role: 'model', text: 'Batch reply' } } }],
				},
			},
		]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'Hello',
				'options.batching.batching.itemsPerBatch': 2,
			},
			{ itemCount: 3, httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(httpMock).toHaveBeenCalledTimes(3);
		expect(result[0]).toHaveLength(3);
	});

	it('passes generationSpec.modelId when options.modelId is set and omits it when empty', async () => {
		const httpMock = vi.fn().mockResolvedValue([
			{
				answer: {
					state: 'SUCCEEDED',
					replies: [{ groundedContent: { content: { role: 'model', text: 'OK' } } }],
				},
			},
		]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'Hello',
				'options.modelId': 'gemini-4-neon',
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		await node.execute.call(ctx);
		expect(httpMock.mock.calls[0][1].body.generationSpec).toEqual({ modelId: 'gemini-4-neon' });

		const { ctx: autoCtx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'Hello',
				'options.modelId': '',
			},
			{ httpRequestWithAuthentication: httpMock },
		);
		await node.execute.call(autoCtx);
		expect(httpMock.mock.calls[1][1].body.generationSpec).toBeUndefined();
	});

	it('executes image:generate with custom output field and filename', async () => {
		const httpMock = vi
			.fn()
			.mockResolvedValueOnce([
				{
					sessionInfo: {
						session: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/temp-1',
					},
					answer: {
						state: 'SUCCEEDED',
						replies: [
							{
								groundedContent: {
									content: { role: 'model', file: { fileId: 'img-1', mimeType: 'image/png' } },
								},
							},
						],
					},
				},
			])
			.mockResolvedValueOnce({
				body: Buffer.from('fake-png-bytes'),
				headers: { 'content-type': 'image/png' },
			});

		const { ctx } = createExecuteContext(
			{
				authentication: 'serviceAccount',
				resource: 'image',
				operation: 'generate',
				prompt: 'A sunlit studio',
				returnAs: 'binary',
				'options.binaryPropertyOutput': 'imageOut',
				'options.outputFileName': 'studio.png',
				'options.returnFullResponse': true,
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(result[0][0].binary?.imageOut.fileName).toBe('studio.png');
		expect(result[0][0].json).toMatchObject({
			status: 'SUCCEEDED',
			files: [
				{
					field: 'imageOut',
					fileName: 'studio.png',
					mimeType: 'image/png',
					fileId: 'img-1',
				},
			],
		});
		expect(result[0][0].json.session).toBe(
			'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/temp-1',
		);
	});

	it('maps comma-separated output fields and filenames into a single item for multiple images', async () => {
		const session =
			'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/temp-multi';
		const httpMock = vi
			.fn()
			.mockResolvedValueOnce([
				{
					sessionInfo: { session },
					answer: {
						state: 'SUCCEEDED',
						replies: [
							{ groundedContent: { content: { role: 'model', text: '3 dogs.' } } },
							{ groundedContent: { content: { role: 'model', file: { fileId: 'f1', mimeType: 'image/png' } } } },
							{ groundedContent: { content: { role: 'model', file: { fileId: 'f2', mimeType: 'image/png' } } } },
							{ groundedContent: { content: { role: 'model', file: { fileId: 'f3', mimeType: 'image/png' } } } },
						],
					},
				},
			])
			.mockResolvedValue({
				body: Buffer.from('png-bytes'),
				headers: { 'content-type': 'image/png' },
			});

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'image',
				operation: 'generate',
				prompt: 'Generate 3 dogs',
				'options.binaryPropertyOutput': 'data_1,data_2,data_3',
				'options.outputFileName': 'dog.png,dog_1.png,dog_2.png',
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(result[0]).toHaveLength(1);
		expect(result[0][0].binary?.data_1.fileName).toBe('dog.png');
		expect(result[0][0].binary?.data_2.fileName).toBe('dog_1.png');
		expect(result[0][0].binary?.data_3.fileName).toBe('dog_2.png');
		expect(result[0][0].json).toEqual({ text: '3 dogs.' });
	});

	it('deduplicates repeated text segments in streamAssist chunks', () => {
		const parsed = parseStreamAssistResponse([
			{
				answer: {
					state: 'IN_PROGRESS',
					replies: [
						{ groundedContent: { content: { role: 'model', text: 'Image generated by Nano Banana Pro.' } } },
						{ groundedContent: { content: { role: 'model', text: 'Here are the dogs.' } } },
					],
				},
			},
			{
				answer: {
					state: 'SUCCEEDED',
					replies: [
						{ groundedContent: { content: { role: 'model', text: 'Image generated by Nano Banana Pro.' } } },
					],
				},
			},
		]);
		expect(parsed.text).toBe('Image generated by Nano Banana Pro.Here are the dogs.');
	});

	it('executes video:generate with 10m timeout and downloads generated video', async () => {
		const httpMock = vi
			.fn()
			.mockResolvedValueOnce([
				{
					sessionInfo: {
						session: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/temp-2',
					},
					answer: {
						state: 'SUCCEEDED',
						replies: [
							{
								groundedContent: {
									content: { role: 'model', file: { fileId: 'vid-1', mimeType: 'video/mp4' } },
								},
							},
						],
					},
				},
			])
			.mockResolvedValueOnce({
				body: Buffer.from('fake-mp4-bytes'),
				headers: { 'content-type': 'video/mp4' },
			});

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'video',
				operation: 'generate',
				prompt: 'Misty mountain sunrise',
				returnAs: 'binary',
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(httpMock.mock.calls[0][1].body.toolsSpec).toEqual({ videoGenerationSpec: {} });
		expect(httpMock.mock.calls[0][1].timeout).toBe(600_000);
		expect(result[0][0].binary?.data.mimeType).toBe('video/mp4');
	});

	it('executes deepResearch:research in two steps and exports custom .md binary', async () => {
		const sessionPath =
			'projects/test-project/locations/global/collections/default_collection/engines/test-engine/sessions/dr-md';
		const httpMock = vi
			.fn()
			.mockResolvedValueOnce([
				{
					sessionInfo: { session: sessionPath },
					answer: {
						state: 'SUCCEEDED',
						replies: [{ groundedContent: { content: { role: 'model', text: 'Step 1 plan' } } }],
					},
				},
			])
			.mockResolvedValueOnce([
				{
					sessionInfo: { session: sessionPath },
					answer: {
						state: 'SUCCEEDED',
						replies: [
							{
								groundedContent: {
									content: { role: 'model', text: 'Final report.' },
									textGroundingMetadata: {
										references: [
											{ documentMetadata: { title: 'Source', uri: 'https://example.com' } },
										],
									},
								},
							},
						],
					},
				},
			]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'deepResearch',
				operation: 'research',
				prompt: 'Robot market study',
				'options.downloadMarkdown': true,
				'options.outputFileName': 'market-study',
			},
			{ httpRequestWithAuthentication: httpMock },
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(httpMock.mock.calls[1][1].timeout).toBe(1_800_000);
		expect(result[0][0].binary?.data.fileName).toBe('market-study.md');
		expect(result[0][0].binary?.data.mimeType).toBe('text/markdown; charset=utf-8');
		expect(result[0][0].json).toEqual({ report: 'Final report.' });
	});

	it('skips unsupported input file types without throwing an error', async () => {
		const httpMock = vi.fn().mockResolvedValue([
			{
				sessionInfo: { session: 'projects/p/sessions/s-skip' },
				answer: {
					state: 'SUCCEEDED',
					replies: [{ groundedContent: { content: { role: 'model', text: 'Answered without zip.' } } }],
				},
			},
		]);

		const { ctx } = createExecuteContext(
			{
				authentication: 'oAuth2',
				resource: 'chat',
				operation: 'ask',
				chatMode: 'default',
				prompt: 'Hello',
				'options.inputBinaryProperty': 'data',
			},
			{
				httpRequestWithAuthentication: httpMock,
				assertBinaryData: vi.fn().mockReturnValue({
					fileName: 'archive.zip',
					mimeType: 'application/zip',
				}),
			},
		);

		const node = new GeminiEnterprise();
		const result = await node.execute.call(ctx);

		expect(httpMock).toHaveBeenCalledTimes(1);
		expect(httpMock.mock.calls[0][1].url).toContain(':streamAssist');
		expect(httpMock.mock.calls[0][1].body.fileIds).toBeUndefined();
		expect(result[0][0].json).toEqual({
			text: 'Answered without zip.',
			warnings: ['Skipped unsupported file "archive.zip" (application/zip) from field "data".'],
			skippedFiles: [
				{
					field: 'data',
					fileName: 'archive.zip',
					mimeType: 'application/zip',
					reason: 'Unsupported file type',
				},
			],
		});
	});
});
