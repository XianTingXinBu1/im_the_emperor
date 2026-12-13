import { isRecord, parseContextTokens, type MainlineReply } from './mainline-protocol';
import type { MainlineToolActivity } from './mainline-tools';

export type MainlineMetrics = {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  processingMs?: number;
};

export function parseMainlineMetrics(value: unknown): MainlineMetrics | undefined {
  if (!isRecord(value)) return;
  const { processingMs } = value;
  const metrics = {
    inputTokens: parseContextTokens(value.inputTokens),
    outputTokens: parseContextTokens(value.outputTokens),
    cachedTokens: parseContextTokens(value.cachedTokens),
    processingMs: typeof processingMs === 'number' && Number.isFinite(processingMs) && processingMs >= 0
      ? processingMs : undefined,
  };
  if (Object.values(metrics).some((metric) => metric !== undefined)) return metrics;
}

export type MainlineCompletion = {
  reply: MainlineReply;
  contextTokens?: number;
  reasoning?: string;
  metrics?: MainlineMetrics;
};

export type MainlineProgress = { type: 'reasoning'; delta: string }
  | { type: 'tool'; index: number; tool: MainlineToolActivity; received: number };

export type MainlineStreamEvent = MainlineProgress
  | { type: 'complete'; completion: MainlineCompletion }
  | { type: 'error'; error: string };

export async function* readStreamLines(chunks: AsyncIterable<string>) {
  let buffered = '';
  for await (const chunk of chunks) {
    buffered += chunk;
    let start = 0;
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n', start)) {
      yield buffered.slice(start, end).replace(/\r$/, '');
      start = end + 1;
    }
    buffered = buffered.slice(start);
  }
  if (buffered) yield buffered.replace(/\r$/, '');
}
