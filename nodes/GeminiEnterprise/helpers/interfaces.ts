import type { IDataObject } from 'n8n-workflow';

export type GeminiEnterpriseLocation = 'global' | 'us' | 'eu';

export interface GeminiEnterpriseCredentials {
	projectId: string;
	location: GeminiEnterpriseLocation;
	engineId: string;
}

export interface StreamAssistInlineData {
	mimeType: string;
	data: string;
}

export interface StreamAssistFileRef {
	fileId: string;
	mimeType?: string;
	name?: string;
}

export interface StreamAssistContent {
	role?: string;
	text?: string;
	thought?: boolean;
	inlineData?: StreamAssistInlineData;
	file?: StreamAssistFileRef;
}

export interface GroundingReference {
	content?: string;
	documentMetadata?: {
		document?: string;
		uri?: string;
		title?: string;
		pageIdentifier?: string;
	};
}

export interface StreamAssistReply {
	groundedContent?: {
		content?: StreamAssistContent;
		contentMetadata?: {
			contentKind?: string;
		};
		textGroundingMetadata?: {
			references?: GroundingReference[];
		};
	};
}

export interface StreamAssistResponseChunk {
	answer?: {
		name?: string;
		state?: 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED' | string;
		replies?: StreamAssistReply[];
		diagnosticInfo?: IDataObject;
	};
	sessionInfo?: {
		session?: string;
		queryId?: string;
		turnId?: string;
	};
	assistToken?: string;
}

export interface QueryPart extends IDataObject {
	text?: string;
	mimeType?: string;
	data?: string;
}

export interface StreamAssistRequestBody extends IDataObject {
	query: {
		text?: string;
		parts?: QueryPart[];
	};
	session?: string;
	filter?: string;
	fileIds?: string[];
	answerGenerationMode?: string;
	assistSkippingMode?: string;
	agentsSpec?: {
		agentSpecs?: Array<{
			agentId: string;
		}>;
	};
	toolsSpec?: {
		toolRegistry?: string;
		vertexAiSearchSpec?: {
			dataStoreSpecs: Array<{
				dataStore: string;
			}>;
		};
		webGroundingSpec?: IDataObject;
		imageGenerationSpec?: IDataObject;
		videoGenerationSpec?: IDataObject;
	};
	generationSpec?: {
		modelId?: string;
	};
}

export interface ParsedStreamAssistResult {
	text: string;
	lastText: string;
	textSegments: string[];
	thoughts: string;
	state?: string;
	session?: string;
	queryId?: string;
	turnId?: string;
	assistToken?: string;
	references: GroundingReference[];
	files: StreamAssistFileRef[];
	inlineMedia: StreamAssistInlineData[];
	researchPlan?: string;
	rawChunks: StreamAssistResponseChunk[];
}

export interface AgentView {
	name: string;
	displayName?: string;
	agentType?: string;
}
