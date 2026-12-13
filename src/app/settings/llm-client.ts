import type { LlmConfig, LlmConnection } from '../../lib/llm';
import { parseMainlineSummary, type MainlineTranscriptEntry } from '../../lib/mainline-context';
import { isRecord, parseContextTokens, parseMainlineReply, parseReasoningText, type MainlineMessage } from '../../lib/mainline-protocol';
import type { MainlineSettings } from '../../lib/mainline-settings';
import { parseMainlineMetrics, readStreamLines, type MainlineProgress } from '../../lib/mainline-stream';

type LlmRequest = { action: 'mainline'; config: LlmConfig; messages: MainlineMessage[]; settings: MainlineSettings; stream: true }
  | { action: 'summarize-mainline'; config: LlmConfig; summary?: string; entries: MainlineTranscriptEntry[] }
  | { action: 'test-mainline'; config: LlmConfig }
  | { action: 'list-models'; config: LlmConnection };

async function sendLlmRequest(payload: LlmRequest, signal: AbortSignal) {
  try {
    return await fetch('/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    throw new Error('暂时无法连接游戏服务，请重试。');
  }

}

async function readLlmResponse(response: Response) {
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(result)) {
    throw new Error(isRecord(result) && typeof result.error === 'string' ? result.error : '游戏服务未返回有效的响应。');
  }
  return result;
}

async function requestLlm(payload: LlmRequest, signal: AbortSignal) {
  return readLlmResponse(await sendLlmRequest(payload, signal));
}

function parseCompletion(result: unknown) {
  const reply = isRecord(result) && parseMainlineReply(result.reply);
  if (!reply || !isRecord(result)) throw new Error('游戏服务未返回有效的主线响应。');
  return {
    reply,
    contextTokens: parseContextTokens(result.contextTokens),
    reasoning: parseReasoningText(result.reasoning),
    metrics: parseMainlineMetrics(result.metrics),
  };
}

export async function requestMainline(
  config: LlmConfig, messages: MainlineMessage[], settings: MainlineSettings, signal: AbortSignal,
  report: (updates: MainlineProgress[]) => void,
) {
  const response = await sendLlmRequest({ action: 'mainline', config, messages, settings, stream: true }, signal);
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    return parseCompletion(await readLlmResponse(response));
  }
  if (!response.body) throw new Error('游戏服务未返回有效的主线响应。');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  async function* chunks() {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  }
  let updates: MainlineProgress[] = [];
  let frame = 0;
  const flush = () => {
    frame = 0;
    if (!updates.length) return;
    report(updates);
    updates = [];
  };
  const queue = (progress: MainlineProgress) => {
    updates.push(progress);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  try {
    for await (const line of readStreamLines(chunks())) {
      if (!line) continue;
      const event: unknown = JSON.parse(line);
      if (!isRecord(event)) continue;
      if (event.type === 'complete') return parseCompletion(event.completion);
      if (event.type === 'error' && typeof event.error === 'string') throw new Error(event.error);
      if (event.type === 'reasoning' && typeof event.delta === 'string') queue({ type: 'reasoning', delta: event.delta });
      if (event.type === 'tool' && typeof event.index === 'number' && typeof event.received === 'number' &&
          isRecord(event.tool) && typeof event.tool.name === 'string') {
        const { name, kind, key } = event.tool;
        queue({ type: 'tool', index: event.index, received: event.received, tool: {
          name,
          kind: kind === 'draft' || kind === 'variable' ? kind : undefined,
          key: typeof key === 'string' ? key : undefined,
        } });
      }
    }
  } finally {
    cancelAnimationFrame(frame);
    flush();
    await reader.cancel().catch(() => undefined);
  }
  throw new Error('模型回复中断，请重试。');
}

export async function requestMainlineSummary(
  config: LlmConfig, summary: string | undefined, entries: MainlineTranscriptEntry[], signal: AbortSignal,
) {
  const result = await requestLlm({ action: 'summarize-mainline', config, summary, entries }, signal);
  const updatedSummary = parseMainlineSummary(result.summary);
  if (!updatedSummary) throw new Error('游戏服务未返回有效的剧情摘要。');
  return updatedSummary;
}

export async function testMainlineConnection(config: LlmConfig, signal: AbortSignal) {
  const { ok } = await requestLlm({ action: 'test-mainline', config }, signal);
  if (ok !== true) throw new Error('游戏服务未返回有效的测试结果。');
}

export async function requestModels(config: LlmConnection, signal: AbortSignal) {
  const { models } = await requestLlm({ action: 'list-models', config }, signal);
  if (!Array.isArray(models) || !models.every((id): id is string => typeof id === 'string')) {
    throw new Error('游戏服务未返回有效的模型列表。');
  }
  return models;
}
