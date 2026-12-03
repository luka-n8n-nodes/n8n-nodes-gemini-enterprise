import type {
	IBinaryKeyData,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError, updateDisplayOptions } from 'n8n-workflow';

import { uploadInputContextFiles } from '../../helpers/contextFiles';
import type { GroundingReference, StreamAssistRequestBody } from '../../helpers/interfaces';
import { collectGeneratedMedia } from '../../helpers/media';
import { parseStreamAssistResponse, resolveOutputFileName } from '../../helpers/utils';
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

const DEEP_RESEARCH_STEP2_TIMEOUT_MS = 30 * 60 * 1000;

function buildMarkdownReport(params: {
	prompt: string;
	researchPlan?: string;
	report: string;
	references: GroundingReference[];
}): string {
	const sections: string[] = [`# ${params.prompt}`];

	if (params.researchPlan?.trim()) {
		sections.push(`## Research Plan\n\n${params.researchPlan.trim()}`);
	}

	if (params.report?.trim()) {
		sections.push(`## Report\n\n${params.report.trim()}`);
	}

	if (params.references.length > 0) {
		const refLines = params.references
			.map((ref, idx) => {
				const title = ref.documentMetadata?.title || ref.documentMetadata?.uri || `Source ${idx + 1}`;
				const uri = ref.documentMetadata?.uri;
				return uri ? `${idx + 1}. [${title}](${uri})` : `${idx + 1}. ${title}`;
			})
			.join('\n');
		sections.push(`## References\n\n${refLines}`);
	}

	// Prepend UTF-8 BOM so n8n's Binary View previewer renders CJK characters as UTF-8.
	return `\uFEFF${sections.join('\n\n')}\n`;
}

const properties: INodeProperties[] = [
	promptProperty(
		'e.g. 调研 2026 年服务机器人行业的主要厂商、代表产品和发展趋势，并给出总结',
		'The research topic or question for Deep Research',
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
				displayName: 'Download Report as Markdown (.md)',
				name: 'downloadMarkdown',
				type: 'boolean',
				default: false,
				description:
					'Whether to generate a downloadable .md file containing the research report and references',
			},
			{
				displayName: 'Download Audio Summary',
				name: 'downloadAttachments',
				type: 'boolean',
				default: false,
				description:
					'Whether to download the generated audio/mp3 summary (or other files) as binary data',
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
		resource: ['deepResearch'],
		operation: ['research'],
	},
};

export const description = updateDisplayOptions(displayOptions, properties);

export async function execute(this: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	const prompt = (this.getNodeParameter('prompt', i, '') as string).trim();
	if (!prompt) {
		throw new NodeOperationError(this.getNode(), 'A non-empty prompt is required.', {
			itemIndex: i,
		});
	}

	const downloadMarkdown = this.getNodeParameter('options.downloadMarkdown', i, false) as boolean;
	const downloadAttachments = this.getNodeParameter(
		'options.downloadAttachments',
		i,
		false,
	) as boolean;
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
	const toolsSpec = { webGroundingSpec: {} };

	// Step 1: Generate the research plan and obtain the session ID.
	const step1Body: StreamAssistRequestBody = {
		query: { text: prompt },
		...(uploaded.session ? { session: uploaded.session } : {}),
		...(uploaded.fileIds ? { fileIds: uploaded.fileIds } : {}),
		agentsSpec: {
			agentSpecs: [{ agentId: 'deep_research' }],
		},
		toolsSpec,
	};

	const rawStep1 = await streamAssistRequest.call(this, i, step1Body);
	const parsedStep1 = parseStreamAssistResponse(rawStep1);

	if (!parsedStep1.session) {
		throw new NodeOperationError(
			this.getNode(),
			'Deep Research step 1 did not return a sessionInfo.session to start research.',
			{ itemIndex: i },
		);
	}

	// Step 2: Trigger execution in the same session with "Start Research".
	const step2Body: StreamAssistRequestBody = {
		query: { text: 'Start Research' },
		session: parsedStep1.session,
		agentsSpec: {
			agentSpecs: [{ agentId: 'deep_research' }],
		},
		toolsSpec,
	};

	const rawStep2 = await streamAssistRequest.call(this, i, step2Body, {
		timeoutMs: DEEP_RESEARCH_STEP2_TIMEOUT_MS,
	});
	const parsedStep2 = parseStreamAssistResponse(rawStep2);

	if (parsedStep2.state === 'FAILED' || parsedStep2.state === 'SKIPPED') {
		throw new NodeOperationError(
			this.getNode(),
			`Deep Research ended with state "${parsedStep2.state}".${parsedStep2.text ? ` ${parsedStep2.text}` : ''}`,
			{ itemIndex: i },
		);
	}

	const researchPlan = parsedStep1.researchPlan || parsedStep1.text;
	// The last non-thought text segment in step 2 is the final report.
	const finalReport = parsedStep2.lastText || parsedStep2.text;

	const session = parsedStep2.session || parsedStep1.session;
	const warningFields = uploaded.warnings?.length
		? { warnings: uploaded.warnings, skippedFiles: uploaded.skippedFiles }
		: {};
	const jsonPayload = returnFullResponse
		? {
				status: parsedStep2.state || 'SUCCEEDED',
				...(session ? { session } : {}),
				researchPlan,
				report: finalReport,
				references: parsedStep2.references,
				...warningFields,
			}
		: {
				report: finalReport,
				...warningFields,
			};

	const mdFileName = resolveOutputFileName(
		outputFileName || undefined,
		'text/markdown',
		'deep-research-report',
		'md',
	);

	const markdownBinary = downloadMarkdown
		? await this.helpers.prepareBinaryData(
				Buffer.from(
					buildMarkdownReport({
						prompt,
						researchPlan,
						report: finalReport,
						references: parsedStep2.references,
					}),
					'utf8',
				),
				mdFileName,
				'text/markdown; charset=utf-8',
			)
		: undefined;

	if (downloadAttachments && (parsedStep2.files.length > 0 || parsedStep2.inlineMedia.length > 0)) {
		const mediaItems = await collectGeneratedMedia.call(this, {
			itemIndex: i,
			parsed: parsedStep2,
			binaryPropertyOutput,
			baseName: 'deep-research-summary',
			fallbackMimeType: 'audio/mpeg',
			fallbackExt: 'mp3',
			outputFileName: downloadMarkdown ? undefined : outputFileName || undefined,
		});
		if (mediaItems.length > 0) {
			return mediaItems.map((item, idx) => {
				const binary: IBinaryKeyData = { ...item.binary };
				if (markdownBinary && idx === 0) {
					binary.markdown = markdownBinary;
				}
				return {
					...item,
					binary,
					json: returnFullResponse
						? {
								...item.json,
								...jsonPayload,
							}
						: jsonPayload,
				};
			});
		}
	}

	return [
		{
			...(markdownBinary ? { binary: { [binaryPropertyOutput]: markdownBinary } } : {}),
			json: jsonPayload,
			pairedItem: { item: i },
		},
	];
}
