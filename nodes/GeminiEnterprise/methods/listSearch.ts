import type { ILoadOptionsFunctions, INodeListSearchResult } from 'n8n-workflow';

import { listAgentsRequest } from '../transport';

export async function searchAgents(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const { agentViews } = await listAgentsRequest.call(this);

	const results = agentViews
		.map((agent) => {
			const agentId = agent.name.split('/').pop() ?? agent.name;
			const typeSuffix = agent.agentType ? ` [${agent.agentType}]` : '';
			const label = agent.displayName
				? `${agent.displayName} (${agentId})${typeSuffix}`
				: `${agentId}${typeSuffix}`;
			return {
				name: label,
				value: agentId,
			};
		})
		.filter((item) => {
			if (!filter) return true;
			const lower = filter.toLowerCase();
			return item.name.toLowerCase().includes(lower) || item.value.toLowerCase().includes(lower);
		});

	return {
		results,
	};
}
