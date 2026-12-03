import type { INodeProperties } from 'n8n-workflow';

export const promptProperty = (placeholder: string, description: string): INodeProperties => ({
	displayName: 'Prompt',
	name: 'prompt',
	type: 'string',
	required: true,
	default: '',
	placeholder,
	description,
	typeOptions: {
		rows: 3,
	},
});

export const inputBinaryPropertyOption: INodeProperties = {
	displayName: 'Input Data Field Name',
	name: 'inputBinaryProperty',
	type: 'string',
	default: '',
	placeholder: 'e.g. data or data,image2',
	description:
		'Name of the binary property from the input item to upload as reference file(s) (comma-separated for multiple)',
};

export const binaryPropertyOutputOption: INodeProperties = {
	displayName: 'Put Output File in Field',
	name: 'binaryPropertyOutput',
	type: 'string',
	default: 'data',
	description: 'The name of the output binary field to store the generated file',
};

export const outputFileNameOption: INodeProperties = {
	displayName: 'Custom File Name',
	name: 'outputFileName',
	type: 'string',
	default: '',
	placeholder: 'e.g. result.png or report.md',
	description: 'Optional custom file name for the output binary file',
};

export const modelIdOption: INodeProperties = {
	displayName: 'Model ID',
	name: 'modelId',
	type: 'string',
	default: '',
	placeholder: 'e.g. gemini-4-neon',
	description:
		'Optional model ID (passed in generationSpec.modelId). Leave empty to use Auto.',
};

export const batchingOption: INodeProperties = {
	displayName: 'Batching',
	name: 'batching',
	type: 'fixedCollection',
	default: {},
	placeholder: 'Add Batching',
	options: [
		{
			displayName: 'Batching',
			name: 'batching',
			values: [
				{
					displayName: 'Items per Batch',
					name: 'itemsPerBatch',
					type: 'number',
					default: 5,
					typeOptions: {
						minValue: 1,
						maxValue: 50,
					},
					description: 'Number of input items to process concurrently in each batch',
				},
				{
					displayName: 'Batch Interval (Ms)',
					name: 'batchInterval',
					type: 'number',
					default: 0,
					typeOptions: {
						minValue: 0,
					},
					description: 'Time (in milliseconds) to wait between batches',
				},
			],
		},
	],
};

export const timeoutOption: INodeProperties = {
	displayName: 'Timeout',
	name: 'timeout',
	type: 'number',
	default: 0,
	typeOptions: {
		minValue: 0,
	},
	description: 'Request timeout in milliseconds. Leave 0 to use the default timeout.',
};

export const returnFullResponseOption: INodeProperties = {
	displayName: 'Return the Full Response',
	name: 'returnFullResponse',
	type: 'boolean',
	default: false,
	description:
		'Whether to return the full response payload (status, session, files, references, etc.) instead of only the primary text/report output',
};
