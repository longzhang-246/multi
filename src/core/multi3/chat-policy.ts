export interface TaskResponderContext {
  leadAgentId?: string;
  ownerAgentId?: string;
  reviewerAgentId?: string;
}

/** Programmatic task-scoped reply boundary; never depends on prompt text. */
export function taskResponders(input: TaskResponderContext): Set<string> {
  return new Set([input.leadAgentId, input.ownerAgentId, input.reviewerAgentId].filter((id): id is string => Boolean(id)));
}

export function canRespondToTask(agentId: string, responders: Set<string>): boolean {
  return Boolean(agentId) && responders.has(agentId);
}
