import type { MainlineMetrics } from './mainline-stream';

type MainlineSummaryEntry = { kind: 'player' | 'text'; content: string };
export type MainlineTranscriptEntry = MainlineSummaryEntry & { metrics?: MainlineMetrics };

const maxSummarySourceLength = 24_000;
const maxMainlineSummaryLength = 4_000;

export function parseMainlineSummary(value: unknown) {
  if (typeof value !== 'string') return;
  const summary = value.trim();
  if (summary && JSON.stringify(summary).length <= maxMainlineSummaryLength) return summary;
}

function entryLength(entry: MainlineSummaryEntry) {
  return entry.content.length + 32;
}

export function parseMainlineSummarySource(value: unknown): MainlineSummaryEntry[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const entries: MainlineSummaryEntry[] = [];
  let length = 0;
  for (const entry of value) {
    if ((entry?.kind !== 'player' && entry?.kind !== 'text') ||
        typeof entry.content !== 'string' || !entry.content.trim()) return;
    const source: MainlineSummaryEntry = { kind: entry.kind, content: entry.content };
    length += entryLength(source);
    if (length > maxSummarySourceLength) return;
    entries.push(source);
  }
  return entries;
}

export function mainlineCompressionEnd(transcript: readonly MainlineTranscriptEntry[], retainedTurns: number) {
  let turns = 0;
  // Include the active turn among the turns excluded from the summary.
  for (let index = transcript.length - 1; index >= 0; index--) {
    if (transcript[index].kind === 'player' && turns++ === retainedTurns) return index;
  }
  return 0;
}

export async function summarizeMainlineTurns(
  transcript: readonly MainlineTranscriptEntry[],
  summary: string | undefined,
  summarize: (summary: string | undefined, entries: MainlineTranscriptEntry[]) => Promise<string>,
  signal: AbortSignal,
) {
  let next = 0;
  while (next < transcript.length) {
    signal.throwIfAborted();
    const batch: MainlineSummaryEntry[] = [];
    let length = 0;
    while (next < transcript.length && length + entryLength(transcript[next]) <= maxSummarySourceLength) {
      const { kind, content } = transcript[next++];
      const entry = { kind, content };
      batch.push(entry);
      length += entryLength(entry);
    }
    if (!batch.length) throw new Error('存档中有一条正文记录超出压缩请求的长度限制。');
    summary = await summarize(summary, batch);
  }
  signal.throwIfAborted();
  return summary;
}
