import assert from 'node:assert/strict';
import test from 'node:test';
import { createMainlineSave, deleteMainlineSave, listMainlineSaves, loadMainlineSave, renameMainlineSave, saveMainlineProgress } from '../src/lib/mainline-saves';
import { MainlineSession } from '../src/lib/mainline-session';
import { initialProfile, installSaveStorage, settings, toolCall } from './fixtures';

test('存档可创建、重命名和删除，重命名保留游戏设定及进度', async (t) => {
  installSaveStorage(t);
  const save = createMainlineSave(settings);
  assert.match(save.id, /^[0-9a-f]{32}$/);
  assert.deepEqual(loadMainlineSave(save.id), { ...save, name: undefined });
  await renameMainlineSave(save.id, '  入宫前  ');
  await assert.rejects(renameMainlineSave(save.id, '  '), /存档名称/);
  assert.equal(await saveMainlineProgress(save), 1);
  assert.deepEqual(listMainlineSaves().map(({ id, name }) => ({ id, name })), [{ id: save.id, name: '入宫前' }]);
  assert.deepEqual(loadMainlineSave(save.id).settings, settings);
  await deleteMainlineSave(save.id);
  assert.deepEqual(listMainlineSaves(), []);
  assert.throws(() => loadMainlineSave(save.id), /找不到此存档/);
  await assert.rejects(saveMainlineProgress(save), /存档已删除/);
});

test('开局状态随存档保存，模型从首轮可主动读取主角档案', async (t) => {
  installSaveStorage(t);
  const profile = { age: 18, lifespan: 80, heightCm: 176.5, health: 0, status: '受伤，等待御医' };
  const save = createMainlineSave({ ...settings, nsfw: true }, profile);
  const loaded = loadMainlineSave(save.id);
  assert.equal(loaded.settings.nsfw, true);
  assert.deepEqual(loaded.session.store.variables?.people[0], {
    ...profile, id: 'player', kind: 'player', name: settings.userName,
  });

  const session = new MainlineSession(loaded.settings, loaded.session);
  await session.run('召见御医', {
    context: { baseUrl: 'https://example.com/v1', model: 'test', contextWindow: 1000 },
    transcript: () => loaded.transcript,
    summarize: async () => assert.fail('首轮不应压缩上下文'),
    reply: async (messages) => {
      assert.ok(messages.every(({ content }) => !content?.startsWith('本轮人物记忆：')));
      const result = messages.at(-1);
      if (result?.role !== 'tool') {
        assert.ok(messages.every(({ content }) => !content?.includes(profile.status)));
        return { reply: { role: 'assistant', content: null, tool_calls: [toolCall('read', { path: 'player' })] } };
      }
      const { value: player } = JSON.parse(result.content);
      for (const [field, value] of Object.entries(profile)) assert.equal(player[field], value);
      return { reply: { role: 'assistant', content: null } };
    },
  }, () => {}, new AbortController().signal);
});

test('新存档校验角色数值和 NSFW 年龄，旧存档可继续读取', (t) => {
  const storage = installSaveStorage(t);
  const adultSettings = { ...settings, nsfw: true };
  for (const age of [undefined, null, 17]) {
    assert.throws(() => createMainlineSave(adultSettings, age === undefined ? {} : { age }), /年满 18 岁/);
  }
  assert.throws(() => createMainlineSave(adultSettings, { age: 18.5 }), /age/);
  assert.throws(() => createMainlineSave(settings, { health: 101 }), /健康度/);
  assert.throws(() => createMainlineSave(settings, { heightCm: 0 }), /heightCm/);
  assert.equal(storage.length, 0);

  const save = createMainlineSave(settings, { age: 17 });
  assert.equal(loadMainlineSave(save.id).settings.nsfw, false);
  const key = storage.key(0);
  assert.ok(key);
  storage.setItem(key, JSON.stringify({ ...save, settings: adultSettings }));
  assert.equal(loadMainlineSave(save.id).settings.nsfw, true);
});

test('拒绝覆盖其他页面已更新的存档', async (t) => {
  installSaveStorage(t);
  const save = createMainlineSave(settings);
  const newer = { ...save, transcript: [{ kind: 'player' as const, content: '出城' }] };
  assert.equal(await saveMainlineProgress(newer), 1);
  await assert.rejects(saveMainlineProgress(save), /其他页面更新/);
  assert.deepEqual(loadMainlineSave(save.id).transcript, newer.transcript);
});

test('旧存档和旧检查点可以从存档姓名初始化主角记忆', async (t) => {
  const storage = installSaveStorage(t);
  const save = createMainlineSave(settings);
  const key = storage.key(0);
  assert.ok(key);
  const legacy = { store: { drafts: [], variables: [['health', '80']] }, history: [] };
  const transcript = [{ kind: 'player' as const, content: '入宫' }];
  storage.setItem(key, JSON.stringify({ ...save, transcript, session: {
    ...legacy,
    beforeTurn: { transcriptIndex: 0, state: legacy, start: { input: '入宫' } },
  } }));
  const loaded = loadMainlineSave(save.id);
  const session = new MainlineSession(loaded.settings, loaded.session);
  const expected = { custom: legacy.store.variables, version: 1, turn: 0, people: [{ id: 'player', kind: 'player', name: settings.userName }], relationships: [] };
  assert.deepEqual(session.snapshot().store.variables, expected);
  assert.equal(session.canHardRetry, true);
  let requestedProfile = false;
  await session.run({ type: 'hard-retry' }, {
    context: { baseUrl: 'https://example.com/v1', model: 'test', contextWindow: 1000 },
    transcript: () => loaded.transcript,
    summarize: async () => assert.fail('本轮不应压缩上下文'),
    reply: async (messages) => {
      if (requestedProfile) return { reply: { role: 'assistant', content: null } };
      assert.deepEqual(session.snapshot().store.variables, { ...expected, turn: 1 });
      assert.match(messages.at(-1)?.content ?? '', /主角档案尚缺/);
      requestedProfile = true;
      const update = toolCall('memory_update', { changes: [{ target: 'person', id: 'player', fields: initialProfile }] });
      return { reply: { role: 'assistant', content: null, tool_calls: [update] } };
    },
  }, () => {}, new AbortController().signal);
  assert.equal(session.canRetry, false);
  assert.deepEqual(session.snapshot().store.variables?.people[0], { ...expected.people[0], ...initialProfile });
  assert.deepEqual(session.snapshot().store.variables.custom, legacy.store.variables);
});

test('损坏的回合检查点不会阻止读取原存档', (t) => {
  const storage = installSaveStorage(t);
  const save = createMainlineSave(settings);
  const key = storage.key(0);
  assert.ok(key);
  const transcript = [{ kind: 'player', content: '入宫' }];
  storage.setItem(key, JSON.stringify({ ...save, transcript, session: {
    ...save.session,
    beforeTurn: { transcriptIndex: 0, state: save.session, start: { input: '另一轮输入' } },
  } }));
  const loaded = loadMainlineSave(save.id);
  assert.equal(loaded.session.beforeTurn, undefined);
  assert.deepEqual(loaded.transcript, transcript);
});
