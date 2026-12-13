import { maxMainlineCalls, maxMainlineContext, maxMainlineMessages, type MainlineMessage, type MainlineReply } from './mainline-protocol';
import { MainlineStore, type MainlineStoreState } from './mainline-tools';

const maxHistoryTurns = 6;

type Turn = {
  messages: MainlineMessage[];
  openingMessages: MainlineMessage[];
  toolCount: number;
  unpublishedDrafts: [id: string, error: string][];
};

export type MainlineSessionState = {
  store: MainlineStoreState;
  history: MainlineMessage[][];
  turn?: Turn;
};

function fitsContext(messages: MainlineMessage[]) {
  return messages.length <= maxMainlineMessages && JSON.stringify(messages).length <= maxMainlineContext;
}

export class MainlineSession {
  private readonly store: MainlineStore;
  private history: MainlineMessage[][];
  private turn?: Turn;

  constructor(minLength: number | null, state: MainlineSessionState) {
    this.store = new MainlineStore(minLength, state.store);
    this.history = state.history;
    this.turn = state.turn;
  }

  snapshot(): MainlineSessionState {
    return { store: this.store.snapshot(), history: this.history, turn: this.turn };
  }

  get canRetry() {
    return this.turn !== undefined;
  }

  private closeTurn() {
    if (!this.turn) return;
    this.history = [...this.history, this.turn.messages].slice(-maxHistoryTurns);
    this.turn = undefined;
  }

  async run(
    input: string | undefined,
    request: (messages: MainlineMessage[]) => Promise<MainlineReply>,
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
      let messages = current;
      for (let i = this.history.length - 1; i >= 0; i--) {
        const candidate = [...this.history[i], ...messages];
        if (!fitsContext(candidate)) break;
        messages = candidate;
      }

      const reply = await request(messages);
      if (signal.aborted) return;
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
