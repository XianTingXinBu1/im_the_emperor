import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { parseMainlineMessages, type MainlineCall, type MainlineMessage } from '../src/lib/mainline-protocol';
import { createMainlineSave, loadMainlineSave, saveMainlineProgress } from '../src/lib/mainline-saves';
import { MainlineSession, type MainlineInput, type MainlineTranscriptChange } from '../src/lib/mainline-session';
import type { MainlineTranscriptEntry } from '../src/lib/mainline-context';
import type { MainlineCompletion } from '../src/lib/mainline-stream';
import { installSaveStorage, settings, toolCall } from './fixtures';

type Requests = Parameters<MainlineSession['run']>[1];
const done: MainlineCompletion = { reply: { role: 'assistant', content: null } };
const metrics = { inputTokens: 1234, cachedTokens: 1024, outputTokens: 58, processingMs: 1500 };

function startGame(test: TestContext, minLength: number | null = null) {
  installSaveStorage(test);
  let save = createMainlineSave({ ...settings, minLength });
  let session = new MainlineSession(minLength, save.session);
  const checkpoint = async (entries: MainlineTranscriptEntry[], change?: MainlineTranscriptChange) => {
    const transcript = [...save.transcript];
    if (change?.type === 'truncate') transcript.splice(change.index);
    if (change?.type === 'replace-text') transcript.splice(change.index, 1, ...entries);
    else transcript.push(...entries);
    const next = { ...save, transcript, session: session.snapshot() };
    save = { ...next, revision: await saveMainlineProgress(next) };
  };
  return {
    get save() { return save; },
    get session() { return session; },
    reload() {
      save = loadMainlineSave(save.id);
      session = new MainlineSession(minLength, save.session);
    },
    run(input: MainlineInput | undefined, reply: Requests['reply'], options: Partial<Requests> = {}) {
      return session.run(input, {
        context: { baseUrl: 'https://example.com/v1', model: 'test-model', contextWindow: 1000 },
        transcript: () => save.transcript,
        summarize: async () => assert.fail('本轮不应压缩上下文'),
        ...options,
        reply: async (messages, report) => {
          assert.deepEqual(parseMainlineMessages(messages), messages);
          return reply(messages, report);
        },
      }, checkpoint, new AbortController().signal);
    },
  };
}

function draft(value: string) {
  return toolCall('write', { kind: 'draft', key: 'scene', value });
}

function health(value: string) {
  return toolCall('write', { kind: 'variable', key: 'health', value }, 'write-health');
}

const show = toolCall('show_text', { key: 'scene' });

function calls(...tool_calls: MainlineCall[]): MainlineCompletion {
  return { reply: { role: 'assistant', content: null, tool_calls } };
}

function toolResult(messages: MainlineMessage[], id: string) {
  const result = messages.findLast((message) => message.role === 'tool' && message.tool_call_id === id);
  assert.ok(result?.role === 'tool');
  return JSON.parse(result.content);
}

test('中断后从存档继续当前回合，并能修复字数不足的草稿', async (t) => {
  const game = startGame(t, 3);
  let phase = 0;
  await assert.rejects(game.run('入宫', async (messages) => {
    if (phase++ === 0) return calls(draft('雨！'), show);
    assert.equal(toolResult(messages, show.id).code, 'text_too_short');
    throw new Error('模拟断线');
  }), /模拟断线/);
  assert.deepEqual(game.save.transcript, [{ kind: 'player', content: '入宫' }]);

  game.reload();
  assert.equal(game.session.canRetry, true);
  phase = 0;
  const result = await game.run(undefined, async (messages) => {
    if (phase++ === 0) {
      assert.equal(toolResult(messages, show.id).code, 'text_too_short');
      return { ...calls(draft('宫门开了。'), show), metrics };
    }
    assert.equal(toolResult(messages, show.id).textNumber, 1);
    return done;
  });
  assert.equal(result, undefined);
  game.reload();
  assert.deepEqual(game.save.transcript, [
    { kind: 'player', content: '入宫' },
    { kind: 'text', content: '宫门开了。', metrics },
  ]);
  assert.equal(game.session.canRetry, false);
});

test('已发布正文在中断恢复后只保留一份，新正文继续编号', async (t) => {
  const game = startGame(t);
  let opening: MainlineMessage[] | undefined;
  let interrupted: MainlineMessage[] | undefined;
  await assert.rejects(game.run('进殿', async (messages) => {
    if (!opening) {
      opening = messages;
      return calls(draft('宫门开了。'), show);
    }
    assert.deepEqual(messages.slice(0, opening.length), opening);
    assert.equal(toolResult(messages, show.id).textNumber, 1);
    interrupted = messages;
    throw new Error('模拟断线');
  }), /模拟断线/);
  game.reload();
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['进殿', '宫门开了。']);

  let resumed = false;
  await game.run(undefined, async (messages) => {
    if (!resumed) {
      resumed = true;
      assert.deepEqual(messages, interrupted);
      return calls(draft('群臣迎上来。'), show);
    }
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['进殿', '宫门开了。', '群臣迎上来。']);
});

test('软重试旧正文在原编号替换内容和统计，并标记旧摘要需要刷新', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('赴宴', async () => phase++ === 0 ? calls(draft('宴席开了。'), show) : { ...done, contextTokens: 800 });
  const summarize: Requests['summarize'] = async (summary, entries) => {
    assert.equal(summary, undefined);
    assert.deepEqual(entries, [
      { kind: 'player', content: '赴宴' }, { kind: 'text', content: '宴席开了。' },
    ]);
    return '开席了。';
  };
  phase = 0;
  await game.run('回宫', async () => phase++ === 0 ? calls(draft('车驾回宫。'), show) : done, { summarize });
  phase = 0;
  await game.run({ type: 'soft-retry', textIndex: 1, requirements: '加一句钟声' }, async (messages) => {
    if (phase++ === 0) {
      const reference = messages.find((message) => message.role === 'user' && message.content.includes('待修订正文资料'));
      assert.ok(reference?.role === 'user');
      assert.ok(reference.content.includes('"textNumber":1'));
      assert.ok(reference.content.includes('赴宴'));
      assert.ok(reference.content.includes('宴席开了。'));
      assert.match(messages.at(-1)?.content ?? '', /加一句钟声/);
      return { ...calls(draft('钟响，宴席开了。'), show), metrics };
    }
    assert.equal(toolResult(messages, show.id).textNumber, 1);
    return done;
  });
  game.reload();
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['赴宴', '钟响，宴席开了。', '回宫', '车驾回宫。']);
  assert.deepEqual(game.save.transcript[1].metrics, metrics);
  assert.equal(game.save.session.refreshSummary, true);
  let refreshed = false;
  await game.run('歇息', async (messages) => {
    assert.equal(messages[0].content, '较早回合的剧情摘要：\n钟响后开席。');
    return done;
  }, { summarize: async (summary, entries) => {
    assert.equal(summary, undefined);
    assert.deepEqual(entries.map(({ content }) => content), ['赴宴', '钟响，宴席开了。']);
    refreshed = true;
    return '钟响后开席。';
  } });
  assert.equal(refreshed, true);
  assert.equal(game.save.session.refreshSummary, undefined);
});

test('硬重试从保存的检查点恢复草稿、变量、历史和正文，再用原输入生成', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('整装', async () => phase++ === 0 ? calls(draft('整装完毕。'), health('80'), show) : done);
  const previous = game.save.session;

  phase = 0;
  await game.run('出城', async (messages) => {
    if (phase++ === 0) return calls(draft('城门打开。'), health('65'), show);
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  game.reload();
  assert.equal(game.session.canHardRetry, true);
  assert.deepEqual(game.save.session.store.variables, [['health', '65']]);

  phase = 0;
  await game.run({ type: 'hard-retry' }, async (messages) => {
    if (phase++ === 0) {
      assert.equal(game.save.transcript.at(-1)?.content, '出城');
      assert.deepEqual(game.save.session.store, previous.store);
      assert.deepEqual(game.save.session.history, previous.history);
      assert.match(messages.at(-1)?.content ?? '', /出城/);
      return calls(draft('出了城门。'), health('"受伤"'), show);
    }
    assert.equal(toolResult(messages, 'write-health').code, 'variable_type_mismatch');
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['整装', '整装完毕。', '出城', '出了城门。']);
  assert.deepEqual(game.save.session.store.variables, [['health', '80']]);
});

test('上下文达到 80% 时只压缩较早回合，保留近期历史和阅读区原文', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('进殿', async () => phase++ === 0 ? { ...calls(draft('入殿了。'), show), metrics } : done);
  const oldestEntries = game.save.transcript.map(({ kind, content }) => ({ kind, content }));
  phase = 0;
  await game.run('议事', async () => phase++ === 0 ? calls(draft('群臣在殿中。'), show) : { ...done, contextTokens: 800 });
  assert.equal(game.save.session.summary, undefined);

  let summarized = false;
  await game.run('散朝', async (messages) => {
    assert.equal(messages[0].content, '较早回合的剧情摘要：\n皇帝进殿。');
    assert.equal(messages.some(({ content }) => content === '议事'), true);
    assert.equal(messages.some(({ content }) => content === '进殿'), false);
    return done;
  }, { summarize: async (summary, entries) => {
    assert.equal(summary, undefined);
    assert.deepEqual(entries, oldestEntries);
    summarized = true;
    return '皇帝进殿。';
  } });
  assert.equal(summarized, true);
  game.reload();
  assert.equal(game.save.session.summaryEnd, 2);
  assert.equal(game.save.session.history.length, 2);
  assert.deepEqual(game.save.transcript[1], { kind: 'text', content: '入殿了。', metrics });
});
