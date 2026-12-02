import type { INodeProperties } from 'n8n-workflow';

import * as research from './research.operation';

export { research };

export const description: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: {
			show: {
				resource: ['deepResearch'],
			},
		},
		options: [
			{
				name: 'Run Deep Research',
				value: 'research',
				action: 'Run deep research',
				description: 'Run a multi-step Deep Research report via Gemini Enterprise',
			},
		],
		default: 'research',
	},
	...research.description,
];
