import { NodeOperationError, type IExecuteFunctions, type INodeExecutionData } from 'n8n-workflow';

import * as chat from './chat';
import * as deepResearch from './deepResearch';
import * as image from './image';
import type { GeminiEnterpriseType } from './node.type';
import * as video from './video';

export async function router(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
	const returnData: INodeExecutionData[] = [];
	const items = this.getInputData();
	const resource = this.getNodeParameter('resource', 0);
	const operation = this.getNodeParameter('operation', 0);

	const typed = { resource, operation } as GeminiEnterpriseType;

	let execute: (this: IExecuteFunctions, itemIndex: number) => Promise<INodeExecutionData[]>;
	switch (typed.resource) {
		case 'chat':
			execute = chat[typed.operation].execute;
			break;
		case 'deepResearch':
			execute = deepResearch[typed.operation].execute;
			break;
		case 'image':
			execute = image[typed.operation].execute;
			break;
		case 'video':
			execute = video[typed.operation].execute;
			break;
		default:
			throw new NodeOperationError(
				this.getNode(),
				`The resource "${String(resource)}" / operation "${String(operation)}" is not supported!`,
			);
	}

	const rawBatchSize = this.getNodeParameter(
		'options.batching.batching.itemsPerBatch',
		0,
		5,
	) as number;
	const batchSize = Math.max(1, Number.isFinite(rawBatchSize) ? Math.floor(rawBatchSize) : 5);
	const rawBatchInterval = this.getNodeParameter(
		'options.batching.batching.batchInterval',
		0,
		0,
	) as number;
	const batchInterval = Math.max(0, Number.isFinite(rawBatchInterval) ? rawBatchInterval : 0);

	for (let start = 0; start < items.length; start += batchSize) {
		if (start > 0 && batchInterval > 0) {
			await new Promise((resolve) => setTimeout(resolve, batchInterval));
		}
		const end = Math.min(start + batchSize, items.length);
		const indices = Array.from({ length: end - start }, (_, offset) => start + offset);

		const batchResults = await Promise.all(
			indices.map(async (i) => {
				try {
					return await execute.call(this, i);
				} catch (error) {
					if (this.continueOnFail()) {
						return [
							{
								json: { error: error instanceof Error ? error.message : String(error) },
								pairedItem: { item: i },
							},
						];
					}
					throw new NodeOperationError(this.getNode(), error as Error, {
						itemIndex: i,
						description: (error as { description?: string }).description,
					});
				}
			}),
		);

		for (const res of batchResults) {
			returnData.push(...res);
		}
	}

	return [returnData];
}
