import type { MainlineReply } from './mainline-protocol';
import type { MainlineToolActivity } from './mainline-tools';

export type MainlineCompletion = { reply: MainlineReply; contextTokens?: number; reasoning?: string };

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
