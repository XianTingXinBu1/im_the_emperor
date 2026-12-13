import { maxMainlineCalls, maxMainlineContext, maxMainlineMessages, type MainlineMessage, type MainlineReply } from './mainline-protocol';
import { MainlineStore } from './mainline-tools';

const maxHistoryTurns = 6;

type Turn = {
  messages: MainlineMessage[];
  openingMessages: MainlineMessage[];
  toolCount: number;
};

function fitsContext(messages: MainlineMessage[]) {
  return messages.length <= maxMainlineMessages && JSON.stringify(messages).length <= maxMainlineContext;
}

export class MainlineSession {
  private readonly store = new MainlineStore();
  private history: MainlineMessage[][] = [];
  private turn?: Turn;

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
    showText: (content: string) => void,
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
      };
    }
    const turn = this.turn;
    if (!turn) return;

    while (!signal.aborted) {
      const current = [...turn.openingMessages, ...turn.messages.slice(1)];
      if (!fitsContext(current)) {
        this.closeTurn();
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
        return '本轮工具调用已达上限，可以发送新输入继续。';
      }
      turn.messages.push(reply);
      for (const call of calls) {
        turn.messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(this.store.execute(call, showText)),
        });
      }
      if (!calls.length) {
        this.closeTurn();
        return;
      }
      turn.toolCount += calls.length;
    }
  }
}
