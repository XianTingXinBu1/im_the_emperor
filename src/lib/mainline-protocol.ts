export const maxMainlineCalls = 12;
export const maxMainlineMessages = 130;
export const maxMainlineContext = 160_000;

export type MainlineCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

export type MainlineReply = {
  role: 'assistant';
  content: string | null;
  tool_calls?: MainlineCall[];
};

export type MainlineMessage = MainlineReply
  | { role: 'user'; content: string }
  | { role: 'tool'; tool_call_id: string; content: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseContextTokens(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
}

export function parseMainlineReply(value: unknown): MainlineReply | undefined {
  if (!isRecord(value) || value.role !== 'assistant') return;
  const { content, tool_calls: calls } = value;
  if (content != null && typeof content !== 'string') return;
  if (calls == null) return { role: 'assistant', content: content ?? null };
  if (!Array.isArray(calls) || calls.length > maxMainlineCalls) return;

  const toolCalls: MainlineCall[] = [];
  const ids = new Set<string>();
  for (const call of calls) {
    if (!isRecord(call) || call.type !== 'function' || typeof call.id !== 'string' ||
        !call.id || call.id.length > 256 || ids.has(call.id) || !isRecord(call.function)) return;
    const { name, arguments: args } = call.function;
    if (typeof name !== 'string' || !/^[\w-]{1,64}$/.test(name) || typeof args !== 'string' ||
        args.length > maxMainlineContext) return;
    ids.add(call.id);
    toolCalls.push({ id: call.id, type: 'function', function: { name, arguments: args } });
  }
  return { role: 'assistant', content: content ?? null, tool_calls: toolCalls };
}

export function parseMainlineMessages(value: unknown): MainlineMessage[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxMainlineMessages ||
      JSON.stringify(value).length > maxMainlineContext || value[0]?.role !== 'user') return;

  const messages: MainlineMessage[] = [];
  let awaiting: MainlineCall[] = [];
  for (const message of value) {
    if (!isRecord(message)) return;
    if (awaiting.length) {
      const id = awaiting[0].id;
      if (message.role !== 'tool' || message.tool_call_id !== id || typeof message.content !== 'string') return;
      messages.push({ role: 'tool', tool_call_id: id, content: message.content });
      awaiting = awaiting.slice(1);
    } else if (message.role === 'user' && typeof message.content === 'string' && message.content.trim()) {
      messages.push({ role: 'user', content: message.content });
    } else {
      const reply = parseMainlineReply(message);
      if (!reply) return;
      messages.push(reply);
      awaiting = reply.tool_calls ?? [];
    }
  }
  const lastRole = messages.at(-1)?.role;
  if (awaiting.length || (lastRole !== 'user' && lastRole !== 'tool')) return;
  return messages;
}
