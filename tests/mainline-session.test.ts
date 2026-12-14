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
        assert.match(messages.at(-2)?.content ?? '', /尚缺 预计寿命（lifespan）、身高（heightCm）、角色状态（status）/);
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
      assert.ok(messages.some(({ content }) => content?.includes('加一句钟声')));
      assert.match(messages.at(-1)?.content ?? '', /^本轮人物记忆/);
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
  assert.deepEqual(game.save.session.store.variables.custom, [['health', '65']]);

  phase = 0;
  await game.run({ type: 'hard-retry' }, async (messages) => {
    if (phase++ === 0) {
      assert.equal(game.save.transcript.at(-1)?.content, '出城');
      assert.deepEqual(game.save.session.store, { ...previous.store, variables: { ...previous.store.variables, turn: 2 } });
      assert.deepEqual(game.save.session.history, previous.history);
      assert.equal(messages[previous.history.flat().length].content, '出城');
      return calls(draft('出了城门。'), health('"受伤"'), show);
    }
    assert.equal(toolResult(messages, 'write-health').code, 'variable_type_mismatch');
    assert.equal(toolResult(messages, show.id).textNumber, 2);
    return done;
  });
  assert.deepEqual(game.save.transcript.map(({ content }) => content), ['整装', '整装完毕。', '出城', '出了城门。']);
  assert.deepEqual(game.save.session.store.variables.custom, [['health', '80']]);
});

test('人物记忆更新以工具结果追加，恢复回合时沿用原表，硬重试恢复人物和关系', async (t) => {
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
      assert.match(messages.at(-1)?.content ?? '', /^本轮人物记忆.*沈卿",null,80.*尊敬/);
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

test('出场标记刷新活跃时间，软重试不唤醒，硬重试回滚归档状态，简表不进入历史', async (t) => {
  const game = startGame(t);
  const create = toolCall('memory_update', { changes: [{ target: 'person', id: 'queen', fields: {
    kind: 'female_npc', name: '沈清', socialIdentity: '皇后', weight: 1,
  } }] });
  const publish = toolCall('show_text', { key: 'scene', participantIds: ['queen'] });
  let phase = 0;
  await game.run('设宴', async () => phase++ === 0 ? calls(create, draft('皇后入席。'), publish) : done);
  for (let turn = 2; turn <= 4; turn++) {
    const history = game.save.session.history.flat();
    await game.run('继续', async (messages) => {
      assert.deepEqual(messages.slice(0, history.length), history);
      assert.match(messages.at(-1)?.content ?? '', /^本轮人物记忆.*沈清/);
      assert.equal(messages.filter(({ content }) => content?.startsWith('本轮人物记忆')).length, 1);
      return done;
    });
  }
  await game.run('歇息', async (messages) => {
    assert.doesNotMatch(messages.at(-1)?.content ?? '', /沈清/);
    return done;
  });
  game.reload();
  const archived = game.save.session.store.variables;
  assert.equal(archived?.turn, 5);
  phase = 0;
  await game.run({ type: 'soft-retry', textIndex: 1, requirements: '' }, async () =>
    phase++ === 0 ? calls(toolCall('memory_read', { target: 'person', id: 'queen' }), publish) : done);
  assert.deepEqual(game.save.session.store.variables, archived);
  phase = 0;
  await game.run('请她回来', async (messages) => {
    if (phase++ === 0) return calls(draft('她回来了。'), publish);
    assert.equal(toolResult(messages, publish.id).ok, true);
    return done;
  });
  game.reload();
  assert.equal(game.save.session.store.variables?.turn, 6);
  assert.deepEqual(game.save.session.store.variables?.people[1], { ...archived?.people[1], lastActiveTurn: 6 });
  await game.run({ type: 'hard-retry' }, async (messages) => {
    assert.doesNotMatch(messages.at(-1)?.content ?? '', /沈清/);
    assert.deepEqual(game.save.session.store.variables, { ...archived, turn: 6 });
    return done;
  });
});

test('软重试可以读人物档案，但拒绝更改人物和关系', async (t) => {
  const game = startGame(t);
  let phase = 0;
  await game.run('入宫', async () => phase++ === 0 ? calls(draft('宫门开了。'), show) : done);
  const memory = game.save.session.store.variables;
  const update = toolCall('memory_update', { changes: [{ target: 'person', id: 'player', fields: { health: 20 } }] });
  const read = toolCall('memory_read', { target: 'person', id: 'player' });
  phase = 0;
  await game.run({ type: 'soft-retry', textIndex: 1, requirements: '改写' }, async (messages) => {
    if (phase++ === 0) return calls(update, read, draft('宫门终于开启。'), show);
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
