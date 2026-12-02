import type { AllEntities } from 'n8n-workflow';

type NodeMap = {
	chat: 'ask';
	image: 'generate';
	video: 'generate';
	deepResearch: 'research';
};

export type GeminiEnterpriseType = AllEntities<NodeMap>;
