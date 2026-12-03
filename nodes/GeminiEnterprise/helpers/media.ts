import type { IBinaryKeyData, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { downloadSessionFile, streamAssistRequest } from '../transport';
import { uploadInputContextFiles } from './contextFiles';
import type { ParsedStreamAssistResult, StreamAssistRequestBody } from './interfaces';
import {
	parseStreamAssistResponse,
	resolveOutputFieldName,
	resolveOutputFileName,
} from './utils';

export interface CollectMediaOptions {
	itemIndex: number;
	parsed: ParsedStreamAssistResult;
	binaryPropertyOutput: string;
	baseName: string;
	fallbackMimeType: string;
	fallbackExt: string;
	outputFileName?: string;
}

/**
 * Extracts generated media from a parsed `:streamAssist` response into a single
 * n8n execution item containing all binary fields and a `files` metadata array.
 */
export async function collectGeneratedMedia(
	this: IExecuteFunctions,
	options: CollectMediaOptions,
): Promise<INodeExecutionData[]> {
	const {
		itemIndex,
		parsed,
		binaryPropertyOutput,
		baseName,
		fallbackMimeType,
		fallbackExt,
		outputFileName,
	} = options;

	const binary: IBinaryKeyData = {};
	const files: Array<Record<string, unknown>> = [];

	if (parsed.files.length > 0 && parsed.session) {
		const totalFiles = parsed.files.length;
		for (let idx = 0; idx < totalFiles; idx++) {
			const fileRef = parsed.files[idx];
			const { buffer, mimeType } = await downloadSessionFile.call(
				this,
				itemIndex,
				parsed.session,
				fileRef.fileId,
				fileRef.mimeType || fallbackMimeType,
			);
			const fileName = resolveOutputFileName(
				outputFileName,
				mimeType,
				fileRef.name || baseName,
				fallbackExt,
				idx,
				totalFiles,
			);
			const field = resolveOutputFieldName(binaryPropertyOutput, idx, totalFiles);
			const binaryData = await this.helpers.prepareBinaryData(buffer, fileName, mimeType);
			binary[field] = binaryData;
			files.push({
				field,
				fileName: binaryData.fileName,
				mimeType: binaryData.mimeType,
				fileSize: binaryData.fileSize,
				bytes: buffer.length,
				fileId: fileRef.fileId,
			});
		}
	} else if (parsed.inlineMedia.length > 0) {
		const totalInline = parsed.inlineMedia.length;
		for (let idx = 0; idx < totalInline; idx++) {
			const inline = parsed.inlineMedia[idx];
			const buffer = Buffer.from(inline.data, 'base64');
			const mimeType = inline.mimeType || fallbackMimeType;
			const fileName = resolveOutputFileName(
				outputFileName,
				mimeType,
				baseName,
				fallbackExt,
				idx,
				totalInline,
			);
			const field = resolveOutputFieldName(binaryPropertyOutput, idx, totalInline);
			const binaryData = await this.helpers.prepareBinaryData(buffer, fileName, mimeType);
			binary[field] = binaryData;
			files.push({
				field,
				fileName: binaryData.fileName,
				mimeType: binaryData.mimeType,
				fileSize: binaryData.fileSize,
				bytes: buffer.length,
			});
		}
	}

	if (files.length === 0) {
		return [];
	}

	return [
		{
			binary,
			json: {
				status: parsed.state || 'SUCCEEDED',
				...(parsed.session ? { session: parsed.session } : {}),
				...(parsed.text ? { text: parsed.text } : {}),
				files,
			},
			pairedItem: { item: itemIndex },
		},
	];
}

export async function executeMediaGeneration(
	this: IExecuteFunctions,
	itemIndex: number,
	config: {
		mediaKind: 'image' | 'video';
		baseName: string;
		fallbackMimeType: string;
		fallbackExt: string;
	},
): Promise<INodeExecutionData[]> {
	const prompt = (this.getNodeParameter('prompt', itemIndex, '') as string).trim();
	if (!prompt) {
		throw new NodeOperationError(this.getNode(), 'A non-empty prompt is required.', {
			itemIndex,
		});
	}

	const returnFullResponse = this.getNodeParameter(
		'options.returnFullResponse',
		itemIndex,
		false,
	) as boolean;
	const binaryPropertyOutput =
		(this.getNodeParameter('options.binaryPropertyOutput', itemIndex, 'data') as string).trim() ||
		'data';
	const outputFileName = (
		this.getNodeParameter('options.outputFileName', itemIndex, '') as string
	).trim();

	const uploaded = await uploadInputContextFiles.call(this, itemIndex);

	const body: StreamAssistRequestBody = {
		query: { text: prompt },
		...(uploaded.session ? { session: uploaded.session } : {}),
		...(uploaded.fileIds ? { fileIds: uploaded.fileIds } : {}),
		toolsSpec:
			config.mediaKind === 'image'
				? { imageGenerationSpec: {} }
				: { videoGenerationSpec: {} },
	};

	const rawResponse = await streamAssistRequest.call(this, itemIndex, body, {
		// Video generation typically takes ~1.5-2 minutes; allow 10 minutes as recommended.
		timeoutMs: config.mediaKind === 'video' ? 600_000 : 120_000,
	});
	const parsed = parseStreamAssistResponse(rawResponse);

	if ((parsed.state === 'FAILED' || parsed.state === 'SKIPPED') && parsed.files.length === 0) {
		throw new NodeOperationError(
			this.getNode(),
			`Gemini Enterprise ${config.mediaKind} generation ended with state "${parsed.state}".${parsed.text ? ` ${parsed.text}` : ''}`,
			{ itemIndex },
		);
	}

	const mediaItems = await collectGeneratedMedia.call(this, {
		itemIndex,
		parsed,
		binaryPropertyOutput,
		baseName: config.baseName,
		fallbackMimeType: config.fallbackMimeType,
		fallbackExt: config.fallbackExt,
		outputFileName: outputFileName || undefined,
	});

	const warningFields = uploaded.warnings?.length
		? { warnings: uploaded.warnings, skippedFiles: uploaded.skippedFiles }
		: {};

	if (mediaItems.length > 0) {
		if (returnFullResponse) {
			if (!uploaded.warnings?.length) {
				return mediaItems;
			}
			return mediaItems.map((item) => ({
				...item,
				json: {
					...item.json,
					...warningFields,
				},
			}));
		}
		return mediaItems.map((item) => ({
			...item,
			json: {
				text: parsed.text,
				...warningFields,
			},
		}));
	}

	return [
		{
			json: returnFullResponse
				? {
						status: parsed.state || 'SUCCEEDED',
						...(parsed.session ? { session: parsed.session } : {}),
						text: parsed.text,
						...warningFields,
					}
				: {
						text: parsed.text,
						...warningFields,
					},
			pairedItem: { item: itemIndex },
		},
	];
}
