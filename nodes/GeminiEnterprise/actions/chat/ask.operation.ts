import type { IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { NodeOperationError, updateDisplayOptions } from 'n8n-workflow';

import { uploadInputContextFiles } from '../../helpers/contextFiles';
import type { StreamAssistRequestBody } from '../../helpers/interfaces';
import { collectGeneratedMedia } from '../../helpers/media';
import { parseStreamAssistResponse } from '../../helpers/utils';
import { streamAssistRequest } from '../../transport';
import {
	batchingOption,
	binaryPropertyOutputOption,
	inputBinaryPropertyOption,
	modelIdOption,
	outputFileNameOption,
	promptProperty,
	returnFullResponseOption,
	timeoutOption,
} from '../descriptions';

const properties: INodeProperties[] = [
	{
		displayName: 'Chat Mode',
		name: 'chatMode',
		type: 'options',
		options: [
			{
				name: 'Default Assistant & Search',
				value: 'default',
				description: 'Use the default Gemini Enterprise assistant with web and enterprise search',
			},
			{
				name: 'Custom Agent / Chat ID',
				value: 'custom',
				description: 'Invoke a specific No-code Agent or custom Chat/Agent ID',
			},
		],
		default: 'default',
	},
	{
		displayName: 'Agent / Chat ID',
		name: 'agentId',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		description: 'Select a No-code Agent from the list or enter a custom Agent / Chat ID',
		displayOptions: {
			show: {
				chatMode: ['custom'],
			},
		},
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: {
					searchListMethod: 'searchAgents',
					searchable: true,
				},
			},
			{
				displayName: 'ID',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. 9147537535880583755',
			},
		],
	},
	promptProperty(
		'e.g. Summarize the attached document or recent industry news',
		'The prompt or question to send to Gemini Enterprise',
	),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		options: [
			inputBinaryPropertyOption,
			{
				displayName: 'Download Generated Files',
				name: 'downloadFiles',
				type: 'boolean',
				default: true,
				description: 'Whether to download any files generated in the response as binary data',
			},
			binaryPropertyOutputOption,
			outputFileNameOption,
			modelIdOption,
			returnFullResponseOption,
			batchingOption,
			timeoutOption,
		],
	},
];

const displayOptions = {
	show: {
		resource: ['chat'],
		operation: ['ask'],
	},
};

export const description = updateDisplayOptions(displayOptions, properties);

export async function execute(this: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	const chatMode = this.getNodeParameter('chatMode', i, 'default') as 'default' | 'custom';
	let agentId = '';
	if (chatMode === 'custom') {
		agentId = (
			this.getNodeParameter('agentId', i, '', { extractValue: true }) as string
		).trim();
		if (!agentId) {
			throw new NodeOperationError(this.getNode(), 'An Agent / Chat ID is required.', {
				itemIndex: i,
			});
		}
	}

	const prompt = (this.getNodeParameter('prompt', i, '') as string).trim();
	if (!prompt) {
		throw new NodeOperationError(this.getNode(), 'A non-empty prompt is required.', {
			itemIndex: i,
		});
	}

	const downloadFiles = this.getNodeParameter('options.downloadFiles', i, true) as boolean;
	const returnFullResponse = this.getNodeParameter(
		'options.returnFullResponse',
		i,
		false,
	) as boolean;
	const binaryPropertyOutput =
		(this.getNodeParameter('options.binaryPropertyOutput', i, 'data') as string).trim() || 'data';
	const outputFileName = (
		this.getNodeParameter('options.outputFileName', i, '') as string
	).trim();

	const uploaded = await uploadInputContextFiles.call(this, i);

	const body: StreamAssistRequestBody = {
		query: { text: prompt },
		...(uploaded.session ? { session: uploaded.session } : {}),
		...(uploaded.fileIds ? { fileIds: uploaded.fileIds } : {}),
		...(chatMode === 'custom'
			? { agentsSpec: { agentSpecs: [{ agentId }] } }
			: { toolsSpec: { webGroundingSpec: {} } }),
	};

	const rawResponse = await streamAssistRequest.call(this, i, body);
	const parsed = parseStreamAssistResponse(rawResponse);

	if (parsed.state === 'FAILED' || parsed.state === 'SKIPPED') {
		throw new NodeOperationError(
			this.getNode(),
			`Gemini Enterprise ended with state "${parsed.state}".${parsed.text ? ` ${parsed.text}` : ''}`,
			{ itemIndex: i },
		);
	}

	const warningFields = uploaded.warnings?.length
		? { warnings: uploaded.warnings, skippedFiles: uploaded.skippedFiles }
		: {};

	if (downloadFiles && (parsed.files.length > 0 || parsed.inlineMedia.length > 0)) {
		const mediaItems = await collectGeneratedMedia.call(this, {
			itemIndex: i,
			parsed,
			binaryPropertyOutput,
			baseName: agentId ? `agent-${agentId}-output` : 'gemini-enterprise-output',
			fallbackMimeType: 'application/octet-stream',
			fallbackExt: 'bin',
			outputFileName: outputFileName || undefined,
		});
		if (mediaItems.length > 0) {
			return mediaItems.map((item) => ({
				...item,
				json: returnFullResponse
					? {
							...item.json,
							...(agentId ? { agentId } : {}),
							references: parsed.references,
							...warningFields,
						}
					: {
							text: parsed.text,
							...warningFields,
						},
			}));
		}
	}

	return [
		{
			json: returnFullResponse
				? {
						status: parsed.state || 'SUCCEEDED',
						...(parsed.session ? { session: parsed.session } : {}),
						...(agentId ? { agentId } : {}),
						text: parsed.text,
						references: parsed.references,
						...warningFields,
					}
				: {
						text: parsed.text,
						...warningFields,
					},
			pairedItem: { item: i },
		},
	];
}
