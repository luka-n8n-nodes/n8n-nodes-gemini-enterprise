import { NodeConnectionTypes, type INodeTypeDescription } from 'n8n-workflow';

import * as chat from './chat';
import * as deepResearch from './deepResearch';
import * as image from './image';
import * as video from './video';

export const versionDescription: INodeTypeDescription = {
	displayName: 'Gemini Enterprise',
	name: 'geminiEnterprise',
	icon: 'file:geminiEnterprise.svg',
	group: ['transform'],
	version: 1,
	subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
	description:
		'Interact with Google Gemini Enterprise: Assistant, Chat, Custom Agents, Deep Research, Image and Video Generation',
	defaults: {
		name: 'Gemini Enterprise',
	},
	usableAsTool: true,
	inputs: [NodeConnectionTypes.Main],
	outputs: [NodeConnectionTypes.Main],
	credentials: [
		{
			name: 'geminiEnterpriseOAuth2Api',
			required: true,
			displayOptions: {
				show: {
					authentication: ['oAuth2'],
				},
			},
		},
		{
			name: 'geminiEnterpriseServiceAccountApi',
			required: true,
			displayOptions: {
				show: {
					authentication: ['serviceAccount'],
				},
			},
		},
	],
	properties: [
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'options',
			options: [
				{
					name: 'OAuth2',
					value: 'oAuth2',
				},
				{
					name: 'Service Account',
					value: 'serviceAccount',
				},
			],
			default: 'oAuth2',
		},
		{
			displayName: 'Resource',
			name: 'resource',
			type: 'options',
			noDataExpression: true,
			options: [
				{
					name: 'Assistant and Chat',
					value: 'chat',
				},
				{
					name: 'Deep Research',
					value: 'deepResearch',
				},
				{
					name: 'Image',
					value: 'image',
				},
				{
					name: 'Video',
					value: 'video',
				},
			],
			default: 'chat',
		},
		...chat.description,
		...deepResearch.description,
		...image.description,
		...video.description,
	],
};
