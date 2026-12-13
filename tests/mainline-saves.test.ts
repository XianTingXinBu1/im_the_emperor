import assert from 'node:assert/strict';
import test from 'node:test';
import { createMainlineSave, deleteMainlineSave, listMainlineSaves, loadMainlineSave, renameMainlineSave, saveMainlineProgress } from '../src/lib/mainline-saves';
import { installSaveStorage, settings } from './fixtures';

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

test('拒绝覆盖其他页面已更新的存档', async (t) => {
  installSaveStorage(t);
  const save = createMainlineSave(settings);
  const newer = { ...save, transcript: [{ kind: 'player' as const, content: '出城' }] };
  assert.equal(await saveMainlineProgress(newer), 1);
  await assert.rejects(saveMainlineProgress(save), /其他页面更新/);
  assert.deepEqual(loadMainlineSave(save.id).transcript, newer.transcript);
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
