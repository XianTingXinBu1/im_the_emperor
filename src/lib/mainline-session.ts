import type { LlmConfig } from './llm';
import { mainlineCompressionEnd, summarizeMainlineTurns, type MainlineTranscriptEntry } from './mainline-context';
import { maxMainlineCalls, maxMainlineContext, maxMainlineMessages, type MainlineMessage } from './mainline-protocol';
import { MainlineStore, type MainlineStoreState, type MainlineToolActivity } from './mainline-tools';
import type { MainlineCompletion, MainlineProgress } from './mainline-stream';

const compressionThreshold = 0.8;
const summaryPrefix = '较早回合的剧情摘要：\n';

type ContextUsage = Pick<LlmConfig, 'baseUrl' | 'model'> & { tokens: number };

export type MainlineActivityStep = { type: 'reasoning'; text: string } | { type: 'tool'; tool: MainlineToolActivity };

export type MainlineActivity = { type: 'thinking' | 'summarizing' }
  | { type: 'progress'; updates: MainlineProgress[] }
  | { type: 'steps'; steps: MainlineActivityStep[] };

type MainlineRequests = {
  context: Pick<LlmConfig, 'baseUrl' | 'model' | 'contextWindow'>;
  reply: (messages: MainlineMessage[], report: (updates: MainlineProgress[]) => void) => Promise<MainlineCompletion>;
  summarize: (summary: string | undefined, entries: MainlineTranscriptEntry[]) => Promise<string>;
  transcript: () => readonly MainlineTranscriptEntry[];
  onActivity?: (activity: MainlineActivity) => void;
};

type Turn = {
  messages: MainlineMessage[];
  openingMessages: MainlineMessage[];
  toolCount: number;
  unpublishedDrafts: [id: string, error: string][];
  revision?: { textIndex: number; textNumber: number; published?: boolean };
};

type TurnState = {
  store: MainlineStoreState;
  history: MainlineMessage[][];
  summary?: string;
  summaryEnd?: number;
  refreshSummary?: boolean;
  usage?: ContextUsage;
};

type TurnStart = {
  input: string;
  reference?: { textNumber: number; content: string; playerInput?: string };
};

type TurnCheckpoint = { state: TurnState; start: TurnStart; transcriptIndex: number };

export type MainlineSessionState = TurnState & { turn?: Turn; beforeTurn?: TurnCheckpoint };

export type MainlineInput = string | { type: 'soft-retry'; textIndex: number; requirements: string }
  | { type: 'hard-retry' };

export type MainlineTranscriptChange = { type: 'truncate' | 'replace-text'; index: number };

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
  private store: MainlineStore;
  private history: MainlineMessage[][];
  private summary?: string;
  private summaryEnd: number;
  private refreshSummary: boolean;
  private usage?: ContextUsage;
  private turn?: Turn;
  private beforeTurn?: TurnCheckpoint;

  constructor(private readonly minLength: number | null, state: MainlineSessionState) {
    this.store = new MainlineStore(minLength, state.store);
    this.history = state.history;
    this.summary = state.summary;
    this.summaryEnd = state.summaryEnd ?? 0;
    this.refreshSummary = state.refreshSummary === true;
    this.usage = state.usage;
    this.turn = state.turn;
    this.beforeTurn = state.beforeTurn;
  }

  private snapshotTurnState(): TurnState {
    return {
      store: this.store.snapshot(), history: this.history, summary: this.summary, summaryEnd: this.summaryEnd,
      refreshSummary: this.refreshSummary || undefined, usage: this.usage,
    };
  }

  snapshot(): MainlineSessionState {
    return { ...this.snapshotTurnState(), turn: this.turn, beforeTurn: this.beforeTurn };
  }

  get canRetry() {
    return this.turn !== undefined;
  }

  get canHardRetry() {
    return this.beforeTurn !== undefined;
  }

  get revisionTextIndex() {
    return this.turn?.revision?.textIndex;
  }

  private openTurn({ input, reference }: TurnStart, revision?: Turn['revision']) {
    const openingMessages: MainlineMessage[] = [
      { role: 'user', content: `可用草稿 ID 和变量名称：${JSON.stringify(this.store.keys)}` },
    ];
    if (reference) {
      openingMessages.push({ role: 'user', content: `待修订正文资料：${JSON.stringify(reference)}` });
    }
    openingMessages.push({ role: 'user', content: reference ? input : `请开始工作流，本轮用户输入：${input}。` });
    this.turn = {
      messages: [{ role: 'user', content: input }],
      openingMessages,
      toolCount: 0,
      unpublishedDrafts: [],
      revision,
    };
  }

  private closeTurn() {
    if (!this.turn) return;
    const history = [...this.history];
    if (this.turn.revision && history.length) {
      history[history.length - 1] = [...history[history.length - 1], ...this.turn.messages];
    } else {
      history.push(this.turn.messages);
    }
    this.history = history.slice(fittingHistoryStart(history, []));
    this.turn = undefined;
  }

  async run(
    input: MainlineInput | undefined,
    requests: MainlineRequests,
    checkpoint: (entries: MainlineTranscriptEntry[], change?: MainlineTranscriptChange) => void | Promise<void>,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (signal.aborted) return;
    if (typeof input === 'object' && input.type === 'hard-retry') {
      if (!this.beforeTurn) return '当前回合没有可恢复的回合记录。';
      const { state, start, transcriptIndex } = this.beforeTurn;
      this.store = new MainlineStore(this.minLength, state.store);
      this.history = state.history;
      this.summary = state.summary;
      this.summaryEnd = state.summaryEnd ?? 0;
      this.refreshSummary = state.refreshSummary === true;
      this.usage = state.usage;
      this.openTurn(start);
      await checkpoint([{ kind: 'player', content: start.input }], { type: 'truncate', index: transcriptIndex });
    } else if (typeof input === 'string') {
      this.closeTurn();
      const start = { input };
      this.beforeTurn = { state: this.snapshotTurnState(), start, transcriptIndex: requests.transcript().length };
      this.openTurn(start);
      await checkpoint([{ kind: 'player', content: input }]);
    } else if (input) {
      const { textIndex } = input;
      const transcript = requests.transcript();
      const target = transcript[textIndex];
      if (target?.kind !== 'text') return '找不到要重试的正文。';
      const earlier = transcript.slice(0, textIndex);
      const textNumber = 1 + earlier.filter(({ kind }) => kind === 'text').length;
      const requirements = input.requirements.trim();
      const start = {
        input: requirements
          ? `用户说'${requirements}'，对你生成的正文"${textNumber}"不满意 要求你重新编辑正文并发布。`
          : `用户对你生成的正文"${textNumber}"不满意 要求你重新编辑正文并发布`,
        reference: { textNumber, content: target.content, playerInput: earlier.findLast(({ kind }) => kind === 'player')?.content },
      };
      this.closeTurn();
      this.openTurn(start, { textIndex, textNumber });
      await checkpoint([]);
    }
    const turn = this.turn;
    if (!turn) return;

    let textNumber = requests.transcript().filter(({ kind }) => kind === 'text').length;
    while (!signal.aborted) {
      const current = [...turn.openingMessages, ...turn.messages.slice(1)];
      if (!fitsContext(current)) {
        this.closeTurn();
        await checkpoint([]);
        return '本轮上下文已达上限，可以发送新输入继续。';
      }
      const { baseUrl, model, contextWindow } = requests.context;
      const shouldCompress = this.usage?.baseUrl === baseUrl && this.usage.model === model &&
        this.usage.tokens >= contextWindow * compressionThreshold;
      if (!turn.revision && (shouldCompress || this.refreshSummary)) {
        const transcript = requests.transcript();
        const retainedTurns = Math.floor(this.history.length / 2);
        const compressionEnd = shouldCompress ? mainlineCompressionEnd(transcript, retainedTurns) : 0;
        const end = Math.max(compressionEnd, this.summaryEnd);
        if (end > this.summaryEnd || this.refreshSummary) {
          requests.onActivity?.({ type: 'summarizing' });
          const summary = await summarizeMainlineTurns(
            transcript.slice(this.refreshSummary ? 0 : this.summaryEnd, end),
            this.refreshSummary ? undefined : this.summary, requests.summarize, signal,
          );
          if (signal.aborted) return;
          this.summary = summary;
          if (compressionEnd > this.summaryEnd) this.history = this.history.slice(this.history.length - retainedTurns);
          this.summaryEnd = end;
          this.refreshSummary = false;
          this.usage = undefined;
          await checkpoint([]);
          if (signal.aborted) return;
        }
      }

      const summary: MainlineMessage[] = this.summary ? [{ role: 'user', content: summaryPrefix + this.summary }] : [];
      if (!fitsContext([...summary, ...current])) summary.length = 0;
      const start = fittingHistoryStart(this.history, [...summary, ...current]);
      const messages = [...summary, ...this.history.slice(start).flat(), ...current];
      requests.onActivity?.({ type: 'thinking' });
      const { reply, contextTokens, reasoning, metrics } = await requests.reply(messages, (updates) => {
        if (!signal.aborted) requests.onActivity?.({ type: 'progress', updates });
      });
      if (signal.aborted) return;
      const steps: MainlineActivityStep[] = reasoning ? [{ type: 'reasoning', text: reasoning }] : [];
      this.usage = contextTokens === undefined ? undefined : { baseUrl, model, tokens: contextTokens };
      const calls = reply.tool_calls ?? [];
      if (turn.toolCount + calls.length > maxMainlineCalls) {
        requests.onActivity?.({ type: 'steps', steps });
        this.closeTurn();
        await checkpoint([]);
        return '本轮工具调用已达上限，可以发送新输入继续。';
      }
      const published: MainlineTranscriptEntry[] = [];
      const { revision } = turn;
      const unpublishedDrafts = new Map(turn.unpublishedDrafts);
      turn.messages.push(reply);
      for (const call of calls) {
        const result = this.store.execute(call, (content) => {
          const entry: MainlineTranscriptEntry = { kind: 'text', content, metrics };
          if (revision) {
            published[0] = entry;
            revision.published = true;
            if (revision.textIndex < this.summaryEnd) this.refreshSummary = true;
            if (this.beforeTurn && revision.textIndex < (this.beforeTurn.state.summaryEnd ?? 0)) {
              this.beforeTurn.state.refreshSummary = true;
            }
            return revision.textNumber;
          }
          published.push(entry);
          return ++textNumber;
        }, (tool) => steps.push({ type: 'tool', tool }));
        if ('draftId' in result && result.draftId !== undefined) {
          if (result.code === 'text_too_short') unpublishedDrafts.set(result.draftId, result.error);
          else if (result.ok) unpublishedDrafts.delete(result.draftId);
        }
        turn.messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
      requests.onActivity?.({ type: 'steps', steps });
      if (!calls.length) {
        this.closeTurn();
        await checkpoint([]);
        const error = unpublishedDrafts.values().next().value;
        if (error) return `有 ${unpublishedDrafts.size} 段正文因字数不足未发布。${error}`;
        if (revision && !revision.published) return '模型未发布修改后的正文，可以再次软重试。';
        return;
      }
      turn.unpublishedDrafts = [...unpublishedDrafts];
      turn.toolCount += calls.length;
      const change = revision && published.length ? { type: 'replace-text' as const, index: revision.textIndex } : undefined;
      await checkpoint(published, change);
    }
  }
}
