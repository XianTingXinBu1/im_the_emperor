import type { LlmConfig } from './llm';
import { mainlineCompressionEnd, summarizeMainlineTurns, type MainlineTranscriptEntry } from './mainline-context';
import { maxMainlineCalls, maxMainlineContext, maxMainlineMessages, type MainlineMessage, type MainlineReply } from './mainline-protocol';
import { MainlineStore, type MainlineStoreState } from './mainline-tools';

const compressionThreshold = 0.8;
const summaryPrefix = '较早回合的剧情摘要：\n';

type ContextUsage = Pick<LlmConfig, 'baseUrl' | 'model'> & { tokens: number };

type MainlineRequests = {
  context: Pick<LlmConfig, 'baseUrl' | 'model' | 'contextWindow'>;
  reply: (messages: MainlineMessage[]) => Promise<{ reply: MainlineReply; contextTokens?: number }>;
  summarize: (summary: string | undefined, entries: MainlineTranscriptEntry[]) => Promise<string>;
  transcript: () => readonly MainlineTranscriptEntry[];
};

type Turn = {
  messages: MainlineMessage[];
  openingMessages: MainlineMessage[];
  toolCount: number;
  unpublishedDrafts: [id: string, error: string][];
};

export type MainlineSessionState = {
  store: MainlineStoreState;
  history: MainlineMessage[][];
  summary?: string;
  summaryEnd?: number;
  usage?: ContextUsage;
  turn?: Turn;
};

function fitsContext(messages: MainlineMessage[]) {
  return messages.length <= maxMainlineMessages && JSON.stringify(messages).length <= maxMainlineContext;
}

function fittingHistoryStart(history: MainlineMessage[][], tail: MainlineMessage[]) {
  let start = history.length;
  let messages = tail;
  while (start > 0) {
    const candidate = [...history[start - 1], ...messages];
    if (!fitsContext(candidate)) break;
    messages = candidate;
    start--;
  }
  return start;
}

export class MainlineSession {
  private readonly store: MainlineStore;
  private history: MainlineMessage[][];
  private summary?: string;
  private summaryEnd: number;
  private usage?: ContextUsage;
  private turn?: Turn;

  constructor(minLength: number | null, state: MainlineSessionState) {
    this.store = new MainlineStore(minLength, state.store);
    this.history = state.history;
    this.summary = state.summary;
    this.summaryEnd = state.summaryEnd ?? 0;
    this.usage = state.usage;
    this.turn = state.turn;
  }

  snapshot(): MainlineSessionState {
    return {
      store: this.store.snapshot(), history: this.history, summary: this.summary, summaryEnd: this.summaryEnd,
      usage: this.usage, turn: this.turn,
    };
  }

  get canRetry() {
    return this.turn !== undefined;
  }

  private closeTurn() {
    if (!this.turn) return;
    const history = [...this.history, this.turn.messages];
    this.history = history.slice(fittingHistoryStart(history, []));
    this.turn = undefined;
  }

  async run(
    input: string | undefined,
    requests: MainlineRequests,
    checkpoint: (published: string[]) => void,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (input !== undefined) {
      this.closeTurn();
      this.turn = {
        messages: [{ role: 'user', content: input }],
        openingMessages: [
          { role: 'user', content: `可用草稿 ID 和变量名称：${JSON.stringify(this.store.keys)}` },
          { role: 'user', content: `请开始工作流，本轮用户输入：${input}。` },
        ],
        toolCount: 0,
        unpublishedDrafts: [],
      };
      checkpoint([]);
    }
    const turn = this.turn;
    if (!turn) return;

    while (!signal.aborted) {
      const current = [...turn.openingMessages, ...turn.messages.slice(1)];
      if (!fitsContext(current)) {
        this.closeTurn();
        checkpoint([]);
        return '本轮上下文已达上限，可以发送新输入继续。';
      }
      const { baseUrl, model, contextWindow } = requests.context;
      if (this.usage?.baseUrl === baseUrl && this.usage.model === model &&
          this.usage.tokens >= contextWindow * compressionThreshold) {
        const transcript = requests.transcript();
        const retainedTurns = Math.floor(this.history.length / 2);
        const end = mainlineCompressionEnd(transcript, retainedTurns);
        if (end > this.summaryEnd) {
          const summary = await summarizeMainlineTurns(
            transcript.slice(this.summaryEnd, end), this.summary, requests.summarize, signal,
          );
          if (signal.aborted) return;
          this.summary = summary;
          this.summaryEnd = end;
          this.history = this.history.slice(this.history.length - retainedTurns);
          this.usage = undefined;
          checkpoint([]);
        }
      }

      const summary: MainlineMessage[] = this.summary ? [{ role: 'user', content: summaryPrefix + this.summary }] : [];
      if (!fitsContext([...summary, ...current])) summary.length = 0;
      const start = fittingHistoryStart(this.history, [...summary, ...current]);
      const messages = [...summary, ...this.history.slice(start).flat(), ...current];
      const { reply, contextTokens } = await requests.reply(messages);
      if (signal.aborted) return;
      this.usage = contextTokens === undefined ? undefined : { baseUrl, model, tokens: contextTokens };
      const calls = reply.tool_calls ?? [];
      if (turn.toolCount + calls.length > maxMainlineCalls) {
        this.closeTurn();
        checkpoint([]);
        return '本轮工具调用已达上限，可以发送新输入继续。';
      }
      const published: string[] = [];
      const unpublishedDrafts = new Map(turn.unpublishedDrafts);
      turn.messages.push(reply);
      for (const call of calls) {
        const result = this.store.execute(call, (content) => published.push(content));
        if (result.draftId !== undefined) {
          if (result.code === 'text_too_short') unpublishedDrafts.set(result.draftId, result.error);
          else if (result.ok) unpublishedDrafts.delete(result.draftId);
        }
        turn.messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
      if (!calls.length) {
        this.closeTurn();
        checkpoint([]);
        const error = unpublishedDrafts.values().next().value;
        return error && `有 ${unpublishedDrafts.size} 段正文因字数不足未发布。${error}`;
      }
      turn.unpublishedDrafts = [...unpublishedDrafts];
      turn.toolCount += calls.length;
      checkpoint(published);
    }
  }
}
