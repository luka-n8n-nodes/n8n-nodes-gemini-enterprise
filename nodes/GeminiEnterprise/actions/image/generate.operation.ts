import type { IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { updateDisplayOptions } from 'n8n-workflow';

import { executeMediaGeneration } from '../../helpers/media';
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
	promptProperty(
		'e.g. A minimalist architectural illustration of a sunlit studio',
		'A text description of the image to generate',
	),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		options: [
			inputBinaryPropertyOption,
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
		resource: ['image'],
		operation: ['generate'],
	},
};

export const description = updateDisplayOptions(displayOptions, properties);

export async function execute(this: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	return await executeMediaGeneration.call(this, i, {
		mediaKind: 'image',
		baseName: 'gemini-enterprise-image',
		fallbackMimeType: 'image/png',
		fallbackExt: 'png',
	});
}
