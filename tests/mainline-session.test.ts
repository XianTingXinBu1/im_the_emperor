import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { maxMainlineCalls, maxMainlineContext, parseMainlineMessages, type MainlineCall, type MainlineMessage } from '../src/lib/mainline-protocol';
import { createMainlineSave, loadMainlineSave, saveMainlineProgress } from '../src/lib/mainline-saves';
import { MainlineSession, type MainlineInput, type MainlineTranscriptChange } from '../src/lib/mainline-session';
import type { MainlineTranscriptEntry } from '../src/lib/mainline-context';
import type { MainlineCompletion } from '../src/lib/mainline-stream';
import type { PlayerInitialProfile } from '../src/lib/mainline-memory';
import { initialProfile, installSaveStorage, settings, toolCall } from './fixtures';

type Requests = Parameters<MainlineSession['run']>[1];
const done: MainlineCompletion = { reply: { role: 'assistant', content: null } };
const metrics = { inputTokens: 1234, cachedTokens: 1024, outputTokens: 58, processingMs: 1500 };

function startGame(test: TestContext, minLength: number | null = null, profile: PlayerInitialProfile = initialProfile) {
  installSaveStorage(test);
  let save = createMainlineSave({ ...settings, minLength }, profile);
  let session = new MainlineSession(save.settings, save.session);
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
      session = new MainlineSession(save.settings, save.session);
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
  return toolCall('write', { path: 'custom.health', value }, 'write-health');
}

const show = toolCall('show_text', { key: 'scene' });
const confirm = (people = ['player']) => toolCall('scene_participants', { key: 'scene', people });

function calls(...tool_calls: MainlineCall[]): MainlineCompletion {
  return { reply: { role: 'assistant', content: null, tool_calls } };
}

function toolResult(messages: MainlineMessage[], id: string) {
  const result = messages.findLast((message) => message.role === 'tool' && message.tool_call_id === id);
  assert.ok(result?.role === 'tool');
  return JSON.parse(result.content);
}

function updateProfile(fields: PlayerInitialProfile) {
  return toolCall('write', { path: 'player', fields });
}

test('主角基本字段存入档案后才可结束，已填写的值和零健康度计入', async (t) => {
  const game = startGame(t, null, { age: 23, health: 0 });
  let phase = 0;
  const notice = await game.run('入宫', async (messages) => {
    switch (phase++) {
      case 0:
        assert.match(messages.at(-1)?.content ?? '', /尚缺 预计寿命（lifespan）、身高（heightCm）、角色状态（status）/);
        return done;
      case 1:
        assert.match(messages.at(-1)?.content ?? '', /尚缺 .*lifespan.*heightCm.*status/);
        return calls(updateProfile({ lifespan: 80, heightCm: 178, status: null }));
      case 2:
        assert.equal(toolResult(messages, 'write').ok, true);
        return done;
      case 3:
        assert.match(messages.at(-1)?.content ?? '', /尚缺 角色状态（status）。/);
        return calls(updateProfile({ status: '初登皇位' }));
      default:
        assert.equal(toolResult(messages, 'write').ok, true);
        return done;
    }
  });
  assert.equal(notice, undefined);
  assert.equal(phase, 5);
  game.reload();
  assert.equal(game.session.canRetry, false);
  assert.deepEqual(game.save.session.store.variables?.people[0], {
    id: 'player', name: settings.userName, kind: 'player', age: 23, health: 0,
    lifespan: 80, heightCm: 178, status: '初登皇位',
  });
});

test('模型反复结束时保留未完成回合，重载后须继续补齐才能换回合', async (t) => {
  const game = startGame(t, null, {});
  let attempts = 0;
  const notice = await game.run('入宫', async () => {
    attempts++;
    return done;
  });
  assert.equal(attempts, 3);
  assert.match(notice ?? '', /仍缺 .*age.*status.*继续本轮/);
  game.reload();
  assert.equal(game.session.canRetry, true);
  assert.equal(game.session.needsPlayerProfile, true);
  assert.equal(game.save.session.history.length, 0);
  assert.match(await game.run('出城', async () => assert.fail('不得开启新回合')) ?? '', /继续本轮/);
  let phase = 0;
  assert.equal(await game.run(undefined, async (messages) => {
    if (phase++ === 0) {
      assert.match(messages.at(-1)?.content ?? '', /主角档案尚缺/);
      return calls(updateProfile(initialProfile));
    }
    return done;
  }), undefined);
  assert.deepEqual(game.save.transcript, [{ kind: 'player', content: '入宫' }]);
  assert.equal(game.session.canRetry, false);
});

test('补齐期间遇到工具或上下文上限时仍可继续同一回合', async (t) => {
  const game = startGame(t, null, {});
  const read = toolCall('memory_read', { target: 'person', id: 'player' });
  let phase = 0;
  const toolLimit = await game.run('入宫', async () => {
    if (phase++ === 0) return calls(...Array.from({ length: maxMainlineCalls }, (_, index) => ({ ...read, id: 'read-' + index })));
    return calls(read);
  });
  assert.match(toolLimit ?? '', /工具调用已达上限.*继续本轮/);
  game.reload();
  assert.equal(game.session.needsPlayerProfile, true);
  const contextLimit = await game.run(undefined, async () => ({
    reply: { role: 'assistant', content: null, reasoning_content: '住'.repeat(maxMainlineContext), tool_calls: [read] },
  }));
  assert.match(contextLimit ?? '', /上下文已达上限.*继续本轮/);
  game.reload();
  assert.equal(game.session.needsPlayerProfile, true);
  phase = 0;
  assert.equal(await game.run(undefined, async (messages) => {
    if (phase++ === 0) {
      assert.equal(messages[0].content, '入宫');
      assert.equal(game.session.snapshot().store.variables?.turn, 1);
      return calls(updateProfile(initialProfile));
    }
    return done;
  }), undefined);
  assert.equal(game.session.canRetry, false);
});

test('中断后从存档继续当前回合，并能修复字数不足的草稿', async (t) => {
  const game = startGame(t, 3);
  let phase = 0;
  await assert.rejects(game.run('入宫', async (messages) => {
    if (phase++ === 0) return calls(confirm(), draft('雨！'), show);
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
      assert.deepEqual(game.save.session.store.confirmedDrafts, ['scene']);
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
      return calls(confirm(), draft('宫门开了。'), show);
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
      return calls(confirm(), draft('群臣迎上来。'), show);
    }
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['进殿', '宫门开了。', '群臣迎上来。']);
});

test('软重试旧正文在原编号替换内容和统计，并标记旧摘要需要刷新', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('赴宴', async () => phase++ === 0 ? calls(confirm(), draft('宴席开了。'), show) : { ...done, contextTokens: 800 });
  const summarize: Requests['summarize'] = async (summary, entries) => {
    assert.equal(summary, undefined);
    assert.deepEqual(entries, [
      { kind: 'player', content: '赴宴' }, { kind: 'text', content: '宴席开了。' },
    ]);
    return '开席了。';
  };
  phase = 0;
  await game.run('回宫', async () => phase++ === 0 ? calls(confirm(), draft('车驾回宫。'), show) : done, { summarize });
  phase = 0;
  await game.run({ type: 'soft-retry', textIndex: 1, requirements: '加一句钟声' }, async (messages) => {
    if (phase++ === 0) {
      const reference = messages.find((message) => message.role === 'user' && message.content.includes('待修订正文资料'));
      assert.ok(reference?.role === 'user');
      assert.ok(reference.content.includes('"textNumber":1'));
      assert.ok(reference.content.includes('赴宴'));
      assert.ok(reference.content.includes('宴席开了。'));
      assert.ok(messages.some(({ content }) => content?.includes('加一句钟声')));
      assert.ok(messages.every(({ content }) => !content?.startsWith('本轮人物记忆：')));
      return { ...calls(confirm(), draft('钟响，宴席开了。'), show), metrics };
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
  await game.run('整装', async () => phase++ === 0 ? calls(confirm(), draft('整装完毕。'), health('80'), show) : done);
  const previous = game.save.session;

  phase = 0;
  await game.run('出城', async (messages) => {
    if (phase++ === 0) return calls(confirm(), draft('城门打开。'), health('65'), show);
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  game.reload();
  assert.equal(game.session.canHardRetry, true);
  assert.deepEqual(game.save.session.store.variables.custom, [['health', '65']]);

  phase = 0;
  await game.run({ type: 'hard-retry' }, async (messages) => {
    if (phase++ === 0) {
      assert.equal(game.save.transcript.at(-1)?.content, '出城');
      assert.deepEqual(game.save.session.store, { ...previous.store, variables: { ...previous.store.variables, turn: 2 } });
      assert.deepEqual(game.save.session.history, previous.history);
      assert.equal(messages[previous.history.flat().length].content, '出城');
      return calls(confirm(), draft('出了城门。'), health('"受伤"'), show);
    }
    assert.equal(toolResult(messages, 'write-health').code, 'variable_type_mismatch');
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['整装', '整装完毕。', '出城', '出了城门。']);
  assert.deepEqual(game.save.session.store.variables.custom, [['health', '80']]);
});

test('人物记忆按需读取，继续本轮和硬重试正确恢复人物及关系', async (t) => {
  const game = startGame(t);
  const update = (...changes: object[]) => toolCall('write', { changes });
  const person = (fields: object) => ({ path: 'characters.shen', fields });
  const relation = (notes: string) => ({ path: 'relationships.trust', fields: { notes } });
  const read = toolCall('read', { path: 'characters.shen' });
  let phase = 0;
  await game.run('进殿', async () => phase++ === 0 ? calls(update(
    person({ kind: 'male_npc', name: '沈卿', health: 80 }),
    { path: 'relationships.trust', fields: { kind: 'attitude', fromId: 'shen', toId: 'player', notes: '尊敬' } },
  )) : done);
  const previous = game.save.session.store.variables;
  assert.ok(previous);
  const olderHistory = game.save.session.history.flat();
  let opening: MainlineMessage[] = [];
  let interrupted: MainlineMessage[] = [];

  phase = 0;
  await assert.rejects(game.run('让他进来', async (messages) => {
    if (phase++ === 0) {
      opening = messages;
      assert.deepEqual(messages.slice(0, olderHistory.length), olderHistory);
      assert.equal(messages[olderHistory.length].content, '让他进来');
      assert.equal(messages.length, olderHistory.length + 2);
      assert.doesNotMatch(messages.at(-1)?.content ?? '', /沈卿|尊敬|本轮人物记忆/);
      return calls(update(person({ health: 65 }), relation('担忧')));
    }
    assert.deepEqual(messages.slice(0, opening.length), opening);
    assert.equal(toolResult(messages, 'write').ok, true);
    interrupted = messages;
    throw new Error('模拟断线');
  }), /模拟断线/);

  game.reload();
  assert.equal(game.save.session.store.variables?.people[1].health, 65);
  assert.equal(game.save.session.store.variables?.relationships[0].notes, '担忧');
  phase = 0;
  await game.run(undefined, async (messages) => {
    if (phase++ === 0) {
      assert.deepEqual(messages, interrupted);
      return calls(read);
    }
    assert.equal(toolResult(messages, read.id).value.health, 65);
    return done;
  });

  await game.run({ type: 'hard-retry' }, async (messages) => {
    assert.deepEqual(messages, opening);
    assert.deepEqual(game.save.session.store.variables, { ...previous, turn: 2 });
    return done;
  });
  game.reload();
  assert.deepEqual(game.save.session.store.variables, { ...previous, turn: 2 });
});

test('换轮和硬重试都要求重新确认，从旧轮留下的草稿仍可读取', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('入宫', async () => phase++ === 0 ? calls(confirm(), draft('宫门开了。')) : done);
  assert.equal(game.save.session.store.confirmedDrafts, undefined);

  phase = 0;
  await assert.rejects(game.run('进殿', async (messages) => {
    if (phase++ === 0) return calls(show);
    if (phase === 2) {
      assert.equal(toolResult(messages, show.id).code, 'scene_participants_required');
      return calls(confirm());
    }
    throw new Error('模拟断线');
  }), /模拟断线/);
  game.reload();
  assert.deepEqual(game.save.session.store.confirmedDrafts, ['scene']);

  phase = 0;
  const notice = await game.run({ type: 'hard-retry' }, async (messages) => {
    if (phase++ === 0) return calls(show);
    assert.equal(toolResult(messages, show.id).code, 'scene_participants_required');
    return done;
  });
  assert.match(notice ?? '', /正文未发布.*scene_participants/);
  assert.deepEqual(game.save.transcript.map(({ kind }) => kind), ['player', 'player']);
});

test('旧回合续跑时移除开场人物简表，软重试可确认旧文的未建档人物', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('设宴', async () => phase++ === 0 ? calls(confirm(), draft('宴席开了。'), show) : done);
  const before = game.save.session.store.variables;
  const revision = { type: 'soft-retry', textIndex: 1, requirements: '' } as const;
  await assert.rejects(game.run(revision, async () => { throw new Error('模拟断线'); }), /模拟断线/);
  const state = game.session.snapshot();
  assert.ok(state.turn);
  state.turn.openingMessages.push({ role: 'user', content: '本轮人物记忆：旧档案内容' });
  await saveMainlineProgress({ ...game.save, session: state });
  game.reload();
  phase = 0;
  await game.run(undefined, async (messages) => {
    assert.ok(messages.every(({ content }) => !content?.includes('旧档案内容')));
    if (phase++ === 0) return calls(confirm(['player', '老管家']));
    if (phase === 2) {
      const result = toolResult(messages, 'scene_participants');
      assert.deepEqual(result.ids, ['player']);
      assert.deepEqual(result.missing, ['老管家']);
      return calls(draft('老管家说，宴席开了。'), show);
    }
    assert.equal(toolResult(messages, show.id).textNumber, 1);
    return done;
  });
  assert.deepEqual(game.save.session.store.variables, before);
  assert.equal(game.save.transcript[1].content, '老管家说，宴席开了。');
});

test('软重试可以读人物档案，但拒绝更改人物和关系', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('入宫', async () => phase++ === 0 ? calls(confirm(), draft('宫门开了。'), show) : done);
  const memory = game.save.session.store.variables;
  const update = toolCall('memory_update', { changes: [{ target: 'person', id: 'player', fields: { health: 20 } }] });
  const read = toolCall('memory_read', { target: 'person', id: 'player' });
  phase = 0;
  await game.run({ type: 'soft-retry', textIndex: 1, requirements: '改写' }, async (messages) => {
    if (phase++ === 0) return calls(confirm(), update, read, draft('宫门终于开启。'), show);
    assert.match(toolResult(messages, update.id).error, /只读/);
    assert.equal(toolResult(messages, read.id).value.name, settings.userName);
    return done;
  });
  game.reload();
  assert.deepEqual(game.save.session.store.variables, memory);
  assert.equal(game.save.transcript[1].content, '宫门终于开启。');
});

test('上下文达到 80% 时只压缩较早回合，保留近期历史和阅读区原文', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('进殿', async () => phase++ === 0 ? { ...calls(confirm(), draft('入殿了。'), show), metrics } : done);
  const oldestEntries = game.save.transcript.map(({ kind, content }) => ({ kind, content }));
  phase = 0;
  await game.run('议事', async () => phase++ === 0 ? calls(confirm(), draft('群臣在殿中。'), show) : { ...done, contextTokens: 800 });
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
