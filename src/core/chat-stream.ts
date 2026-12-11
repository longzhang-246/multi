export type StreamEntry = {
  id: string;
  agentId: string;
  agentName: string;
  text: string;
  startedAt: number;
  updatedAt: number;
};

const store = new Map<string, Map<string, StreamEntry>>();

function bucket(conversationId: string): Map<string, StreamEntry> {
  let map = store.get(conversationId);
  if (!map) {
    map = new Map<string, StreamEntry>();
    store.set(conversationId, map);
  }
  return map;
}

export function streamStart(conversationId: string, id: string, agentId: string, agentName: string): void {
  const now = Date.now();
  bucket(conversationId).set(id, { id, agentId, agentName, text: '', startedAt: now, updatedAt: now });
}

export function streamUpdate(conversationId: string, id: string, text: string): void {
  const entry = bucket(conversationId).get(id);
  if (!entry) return;
  entry.text = String(text || '').slice(-1200);
  entry.updatedAt = Date.now();
}

export function streamFinish(conversationId: string, id: string): void {
  bucket(conversationId).delete(id);
  if (bucket(conversationId).size === 0) store.delete(conversationId);
}

export function streamList(conversationId: string): StreamEntry[] {
  const now = Date.now();
  const list = [...bucket(conversationId).values()].filter((item) => now - item.startedAt < 180000);
  return list.sort((a, b) => a.startedAt - b.startedAt);
}
