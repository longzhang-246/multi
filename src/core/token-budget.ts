/** Central prompt budgets. Keep prompts small; never dump whole repos or long chat history. */
export const TOKEN_BUDGET = Object.freeze({
  fileChars: 12_000,
  totalFileChars: 36_000,
  descriptionChars: 4_000,
  ruleContextChars: 4_000,
  historyMessages: 12,
  historyMessageChars: 800,
  reviewDiffChars: 40_000,
});

export function clipText(value: unknown, limit: number, note = '…[已截断以节省 token]'): string {
  const text = String(value ?? '');
  if (text.length <= limit) return text;
  return text.slice(0, Math.max(0, limit - note.length)) + note;
}

/** Prefer a line boundary so a truncated source file does not end mid-statement. */
export function clipCodeText(value: unknown, limit: number, note = '\n…[已按行截断以节省 token]'): string {
  const text = String(value ?? '');
  if (text.length <= limit) return text;
  const room = Math.max(0, limit - note.length);
  const newline = text.lastIndexOf('\n', room);
  return text.slice(0, newline > room * 0.6 ? newline : room) + note;
}

export function clipHistory<T extends { content: string }>(messages: T[], budget = TOKEN_BUDGET): T[] {
  return messages.slice(-budget.historyMessages).map((message) => ({
    ...message,
    content: clipText(message.content, budget.historyMessageChars),
  }));
}
