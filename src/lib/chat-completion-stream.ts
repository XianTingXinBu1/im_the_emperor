import type { IncomingMessage } from 'node:http';
import { isRecord, maxMainlineCalls, maxMainlineContext } from './mainline-protocol';
import { readStreamLines, type MainlineProgress } from './mainline-stream';
import { mainlineTools } from './mainline-tools';

type StreamTool = { id: string; type: 'function'; function: { name: string; arguments: string } };

const knownTools = new Set(mainlineTools.map(({ function: definition }) => definition.name));

async function* readEvents(response: IncomingMessage) {
  let bytes = 0;
  async function* chunks() {
    for await (const chunk of response.setEncoding('utf8')) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 4 * 1024 * 1024) throw new ChatCompletionStreamError('模型回复过长，请改用其他模型或缩短请求。');
      yield chunk as string;
    }
  }

  let data: string[] = [];
  for await (const line of readStreamLines(chunks())) {
    if (!line && data.length) {
      yield data.join('\n');
      data = [];
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (data.length) yield data.join('\n');
}

export class ChatCompletionStreamError extends Error {}

function appendString(value: string, delta: unknown) {
  return typeof delta === 'string' ? value + delta : value;
}

function previewArguments(raw: string) {
  try {
    if (raw.trimEnd().endsWith('}')) {
      const args: unknown = JSON.parse(raw);
      if (isRecord(args)) return args;
    }
  } catch {
    // A chunk can end with a brace before the arguments are complete.
  }
  const preview: Record<string, unknown> = {};
  const fields = /(?:^\s*\{|,)\s*"(kind|key|id|personId|path|query)"\s*:\s*("(?:[^"\\]|\\.)*")/g;
  for (const [, field, encoded] of raw.slice(0, 1024).matchAll(fields)) {
    try {
      preview[field] = JSON.parse(encoded);
    } catch {
      // Ignore incomplete or invalid string escapes in progress updates.
    }
  }
  return preview;
}

function taggedReasoning(content: string) {
  const start = /^\s*<think>/i.exec(content);
  if (!start) return '';
  const body = content.slice(start[0].length);
  const end = body.search(/<\/think>/i);
  if (end >= 0) return body.slice(0, end);
  const pendingTag = body.lastIndexOf('<');
  return pendingTag >= 0 && '</think>'.startsWith(body.slice(pendingTag).toLowerCase()) ? body.slice(0, pendingTag) : body;
}

export async function readChatCompletionStream(response: IncomingMessage, report: (progress: MainlineProgress) => void) {
  let finish: string | undefined;
  let done = false;
  let sawChoice = false;
  let content = '';
  let reasoningContent: string | undefined;
  let reasoning = '';
  let sentReasoning = '';
  let usage: unknown;
  const tools = new Map<number, StreamTool>();
  const previews = new Map<number, string>();
  const reasoningDetails = new Map<string, Record<string, unknown>>();

  for await (const data of readEvents(response)) {
    if (data === '[DONE]') {
      done = true;
      break;
    }
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      throw new ChatCompletionStreamError('模型返回了无效的流式数据。');
    }
    if (!isRecord(event) || event.error) throw new ChatCompletionStreamError('模型服务在生成期间发生错误，请重试。');
    if (isRecord(event.usage)) usage = event.usage;
    const choice: unknown = Array.isArray(event.choices) ? event.choices[0] : undefined;
    if (!isRecord(choice)) continue;
    sawChoice = true;
    if (typeof choice.finish_reason === 'string') finish = choice.finish_reason;
    const delta = choice.delta;
    if (!isRecord(delta)) continue;

    if (delta.refusal) throw new ChatCompletionStreamError('模型服务拒绝了本次请求，未生成主线内容。');
    content = appendString(content, delta.content);
    if (typeof delta.reasoning_content === 'string') {
      reasoningContent = appendString(reasoningContent ?? '', delta.reasoning_content);
    }
    reasoning = appendString(reasoning, delta.reasoning);
    if (Array.isArray(delta.reasoning_details)) {
      for (const [position, fragment] of delta.reasoning_details.entries()) {
        if (!isRecord(fragment)) continue;
        const key = `${fragment.type}:${fragment.index ?? fragment.id ?? position}`;
        const existing = reasoningDetails.get(key) ?? {};
        const detail = { ...existing, ...fragment };
        for (const field of ['text', 'summary', 'signature', 'data']) {
          if (typeof existing[field] === 'string' && typeof fragment[field] === 'string') {
            detail[field] = existing[field] + fragment[field];
          }
        }
        reasoningDetails.set(key, detail);
      }
    }
    const detailText = reasoningDetails.size && [...reasoningDetails.values()]
      .flatMap((detail) => detail.type === 'reasoning.text' ? [detail.text] : detail.type === 'reasoning.summary' ? [detail.summary] : [])
      .filter((text): text is string => typeof text === 'string' && text.length > 0).join('\n\n');
    const visibleReasoning = reasoningContent || reasoning || detailText || taggedReasoning(content);
    if (visibleReasoning.length > sentReasoning.length && visibleReasoning.startsWith(sentReasoning)) {
      report({ type: 'reasoning', delta: visibleReasoning.slice(sentReasoning.length) });
      sentReasoning = visibleReasoning;
    }

    if (!Array.isArray(delta.tool_calls)) continue;
    for (const fragment of delta.tool_calls) {
      if (!isRecord(fragment) || typeof fragment.index !== 'number' || !Number.isInteger(fragment.index) ||
          fragment.index < 0 || fragment.index >= maxMainlineCalls) {
        throw new ChatCompletionStreamError('模型返回了无效的流式工具调用。');
      }
      const index = fragment.index;
      const tool = tools.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (typeof fragment.id === 'string') tool.id = fragment.id;
      if (isRecord(fragment.function)) {
        tool.function.name = appendString(tool.function.name, fragment.function.name);
        tool.function.arguments = appendString(tool.function.arguments, fragment.function.arguments);
      }
      tools.set(index, tool);
      if (tool.function.arguments.length > maxMainlineContext || tool.function.name.length > 64) {
        throw new ChatCompletionStreamError('模型返回的工具参数过长。');
      }
      const args = previewArguments(tool.function.arguments);
      const key = tool.function.name === 'memory_read' ? args.id
        : tool.function.name === 'search' ? args.query ?? args.personId : args.path ?? args.key;
      const preview = {
        name: knownTools.has(tool.function.name) ? tool.function.name : '',
        kind: args.kind === 'draft' ? 'draft' : args.kind === 'variable' || args.path || args.changes ? 'variable' : undefined,
        key: typeof key === 'string' ? key.slice(0, 80) : undefined,
      } as const;
      const received = tool.function.arguments.length;
      const fingerprint = JSON.stringify([preview, Math.floor(received / 64)]);
      if (previews.get(index) !== fingerprint) {
        previews.set(index, fingerprint);
        report({ type: 'tool', index, tool: preview, received });
      }
    }
  }

  if (!sawChoice || (!done && !finish)) throw new ChatCompletionStreamError('模型回复中断，请重试。');
  const message = {
    role: 'assistant',
    content: content || null,
    ...(tools.size ? { tool_calls: [...tools.entries()].sort(([a], [b]) => a - b).map(([, tool]) => tool) } : {}),
    reasoning_content: reasoningContent,
    reasoning,
    reasoning_details: reasoningDetails.size ? [...reasoningDetails.values()] : undefined,
  };
  return { choices: [{ message, finish_reason: finish }], usage };
}
