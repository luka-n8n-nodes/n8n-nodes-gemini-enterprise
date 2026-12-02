import type { IExecuteFunctions } from 'n8n-workflow';

import { addContextFileRequest } from '../transport';

const EXTENSION_MIME_MAP: Record<string, string> = {
	txt: 'text/plain',
	md: 'text/plain',
	markdown: 'text/plain',
	csv: 'text/csv',
	tsv: 'text/tab-separated-values',
	html: 'text/html',
	htm: 'text/html',
	json: 'application/json',
	xml: 'application/xml',
	pdf: 'application/pdf',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xlsm: 'application/vnd.ms-excel.sheet.macroenabled.12',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	bmp: 'image/bmp',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	svg: 'image/svg+xml',
	webp: 'image/webp',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	aac: 'audio/aac',
	flac: 'audio/flac',
	mp4: 'video/mp4',
	mov: 'video/quicktime',
	webm: 'video/webm',
};

const SUPPORTED_MIME_TYPES = new Set<string>([
	...Object.values(EXTENSION_MIME_MAP),
	'text/xml',
	'audio/mp3',
	'audio/mp4',
	'audio/webm',
	'video/mpeg',
	'video/x-msvideo',
]);

export function normalizeContextFileMimeType(
	mimeType?: string,
	fileName?: string,
): string | undefined {
	const base = mimeType?.split(';')[0]?.trim().toLowerCase();
	if (base === 'text/markdown' || base === 'text/x-markdown') {
		return 'text/plain';
	}
	if (!base || base === 'application/octet-stream') {
		const ext = fileName?.split('.').pop()?.trim().toLowerCase();
		if (ext && EXTENSION_MIME_MAP[ext]) {
			return EXTENSION_MIME_MAP[ext];
		}
	}
	return base || undefined;
}

export function isSupportedContextFile(mimeType?: string, fileName?: string): boolean {
	const normalized = normalizeContextFileMimeType(mimeType, fileName);
	return Boolean(normalized && SUPPORTED_MIME_TYPES.has(normalized));
}

function isUnsupportedFileTypeError(error: unknown): boolean {
	const errObj = error as {
		message?: string;
		description?: string;
		context?: { data?: unknown };
		cause?: { response?: { data?: unknown } };
	};
	const parts = [
		errObj?.message,
		errObj?.description,
		typeof errObj?.context?.data === 'string'
			? errObj.context.data
			: JSON.stringify(errObj?.context?.data ?? ''),
		typeof errObj?.cause?.response?.data === 'string'
			? errObj.cause.response.data
			: JSON.stringify(errObj?.cause?.response?.data ?? ''),
	]
		.filter(Boolean)
		.join(' ');
	return /unsupported file type/i.test(parts);
}

export interface SkippedContextFile {
	field: string;
	fileName: string;
	mimeType?: string;
	reason: string;
}

export interface UploadedContextFilesResult {
	session?: string;
	fileIds?: string[];
	skippedFiles?: SkippedContextFile[];
	warnings?: string[];
}

/**
 * Uploads binary fields specified in `options.inputBinaryProperty` (comma-separated)
 * into a temporary Discovery Engine session and returns `{ session, fileIds, skippedFiles, warnings }`.
 * Files whose type is outside the supported set are silently skipped without failing.
 */
export async function uploadInputContextFiles(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<UploadedContextFilesResult> {
	const rawFields = (
		this.getNodeParameter('options.inputBinaryProperty', itemIndex, '') as string
	).trim();
	if (!rawFields) {
		return {};
	}

	const fieldNames = rawFields
		.split(',')
		.map((f) => f.trim())
		.filter(Boolean);
	if (fieldNames.length === 0) {
		return {};
	}

	let session: string | undefined;
	const fileIds: string[] = [];
	const skippedFiles: SkippedContextFile[] = [];
	const warnings: string[] = [];

	const recordSkipped = (field: string, fileName: string, mimeType?: string) => {
		skippedFiles.push({
			field,
			fileName,
			...(mimeType ? { mimeType } : {}),
			reason: 'Unsupported file type',
		});
		warnings.push(
			`Skipped unsupported file "${fileName}"${mimeType ? ` (${mimeType})` : ''} from field "${field}".`,
		);
	};

	for (const fieldName of fieldNames) {
		const binaryMeta = this.helpers.assertBinaryData(itemIndex, fieldName);
		const fileName = binaryMeta.fileName || `${fieldName}.bin`;
		const normalizedMimeType = normalizeContextFileMimeType(binaryMeta.mimeType, fileName);
		if (!normalizedMimeType || !SUPPORTED_MIME_TYPES.has(normalizedMimeType)) {
			recordSkipped(fieldName, fileName, binaryMeta.mimeType);
			continue;
		}

		const buffer = await this.helpers.getBinaryDataBuffer(itemIndex, fieldName);
		try {
			const uploaded = await addContextFileRequest.call(this, itemIndex, session ?? '-', {
				fileName,
				mimeType: normalizedMimeType,
				fileContentsBase64: buffer.toString('base64'),
			});
			if (uploaded.session) {
				session = uploaded.session;
			}
			if (uploaded.fileId) {
				fileIds.push(uploaded.fileId);
			}
		} catch (error) {
			if (isUnsupportedFileTypeError(error)) {
				recordSkipped(fieldName, fileName, normalizedMimeType);
				continue;
			}
			throw error;
		}
	}

	return {
		...(session ? { session } : {}),
		...(fileIds.length > 0 ? { fileIds } : {}),
		...(skippedFiles.length > 0 ? { skippedFiles, warnings } : {}),
	};
}
