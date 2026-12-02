import type { INodeProperties } from 'n8n-workflow';

import * as ask from './ask.operation';

export { ask };

export const description: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: {
			show: {
				resource: ['chat'],
			},
		},
		options: [
			{
				name: 'Ask / Chat',
				value: 'ask',
				action: 'Ask assistant or run custom agent',
				description:
					'Send a one-off query to Default Assistant or a custom Agent / Chat ID',
			},
		],
		default: 'ask',
	},
	...ask.description,
];
