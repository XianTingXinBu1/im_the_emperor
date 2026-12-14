import assert from 'node:assert/strict';
import test from 'node:test';
import { createMainlineSave, loadMainlineSave, saveMainlineProgress } from '../src/lib/mainline-saves';
import { MainlineStore } from '../src/lib/mainline-tools';
import { layoutRelationshipGraph } from '../src/lib/relationship-graph';
import { initialProfile, installSaveStorage, settings, toolCall } from './fixtures';

function game(nsfw = false) {
  const store = new MainlineStore({ ...settings, nsfw });
  function run(name: string, args: object, readOnly = false) {
    return store.execute(toolCall(name, args), () => assert.fail('不应发布正文'), undefined, readOnly);
  }
  return { store, run };
}

const minister = { path: 'characters.shen', fields: { kind: 'male_npc', name: '沈衡' } };
const doctor = { path: 'characters.yun', fields: { kind: 'female_npc', name: '李芸', age: 26 } };
const relation = { path: 'relationships.peers', fields: { kind: 'bond', fromId: 'shen', toId: 'yun', label: '同窗' } };
const role = { path: 'relationships.minister', fields: { kind: 'role', fromId: 'shen', toId: 'player', label: '臣属' } };
const treasury = { path: 'custom.国库', value: '100' };

test('同一批写入角色、关系、属性与自定义变量，按路径读取和搜索', () => {
  const { store, run } = game();
  const changes = [relation, minister, doctor, treasury, { path: 'player.health', value: '86' }, { path: 'player.status', value: '"康复"' }];
  assert.ok(run('write', { changes }).ok);
  assert.equal(run('read', { path: 'player.health' }).value, 86);
  assert.equal(store.snapshot().variables.people.find((p) => p.kind === 'player')?.status, '康复');
  assert.equal(run('read', { path: treasury.path }).value, 100);
  assert.equal(run('read', { path: 'relationships.peers.label' }).value, '同窗');
  assert.deepEqual((run('search', {}).rows as string[][]).map(([path]) => path),
    ['player', minister.path, doctor.path, relation.path, treasury.path]);
  assert.equal((run('search', { target: 'relationship', personId: 'yun' }).rows as string[][])[0][0], relation.path);
  assert.ok(run('write', { path: minister.path, fields: { health: 90 } }).ok);
  assert.equal(run('read', { path: 'characters.shen.name' }).value, '沈衡');
  assert.ok(run('delete', { path: relation.path }).ok);
  assert.equal(store.snapshot().variables.relationships.length, 0);
  assert.equal(run('read', { path: relation.path }).ok, false);
});

test('非法路径、越界数值、关系缺人、重复字段和只读限制都不会留下半批修改', () => {
  const { store, run } = game();
  assert.ok(run('write', { changes: [doctor, minister, relation, treasury] }).ok);
  store.variables.records.advanceTurn();
  const before = store.snapshot();
  for (const invalid of [
    { path: 'player.health', value: '101' }, { path: 'player', fields: { name: '改名' } },
    { path: 'characters.player', fields: { health: 40 } }, { path: 'characters.shen', remove: true },
    { path: 'characters.yun', fields: { age: 27 } }, { path: 'custom.player.health', value: '55' },
    { path: 'relationships.peers', fields: { toId: 'missing' } }, { path: 'custom.国库', value: '"100"' },
  ]) {
    const result = run('write', { changes: [{ path: 'custom.新变量', value: '1' }, { path: 'characters.yun.age', value: '28' }, invalid] });
    assert.equal(result.ok, false, JSON.stringify(invalid));
    assert.deepEqual(store.snapshot(), before);
  }
  assert.equal(run('write', { changes: [treasury, { path: 'player.health', value: '2' }] }, true).ok, false);
  assert.equal(run('delete', { path: relation.path }, true).ok, false);
  assert.equal(run('read', { path: 'characters.shen.name' }, true).value, '沈衡');
  assert.deepEqual(store.snapshot(), before);
  assert.ok(run('delete', { path: treasury.path }, true).ok);
  assert.equal(run('read', { path: treasury.path }).ok, false);
});

test('NSFW 档案可按需读取已填字段，未成年和关闭开关时不能写入', () => {
  for (const nsfw of [false, true]) {
    const { store, run } = game(nsfw);
    assert.ok(run('write', doctor).ok);
    const update = (age: number) => run('write', { path: doctor.path, fields: { age, cupSize: 'B' } });
    assert.equal(update(17).ok, false);
    assert.equal(update(26).ok, nsfw);
    const restored = new MainlineStore({ ...settings, nsfw }, JSON.parse(JSON.stringify(store.snapshot())));
    const result = restored.execute(toolCall('read', { path: 'characters.yun.cupSize' }), () => assert.fail('不应发布正文'));
    assert.equal(result.ok, nsfw);
    assert.equal(result.value, nsfw ? 'B' : undefined);
  }
});

test('旧人物表和带点号的旧变量名连同回滚点迁移，保存后只存在一份数据', async (t) => {
  const storage = installSaveStorage(t);
  const save = createMainlineSave(settings, initialProfile);
  const { custom: _, ...memory } = save.session.store.variables;
  const legacyPerson = { id: 'shen', kind: 'male_npc' as const, name: '沈衡', weight: 4, lastActiveTurn: 0 };
  memory.people.push(legacyPerson);
  memory.relationships.push({ id: 'role', kind: 'role', fromId: 'shen', toId: 'player', label: '臣属' });
  const old = { store: { drafts: [], variables: [['player.health', '11']], memory }, history: [] };
  const key = storage.key(0)!;
  storage.setItem(key, JSON.stringify({ ...save, transcript: [{ kind: 'player', content: '入宫' }],
    session: { ...old, beforeTurn: { state: old, start: { input: '入宫' }, transcriptIndex: 0 } } }));
  const loaded = loadMainlineSave(save.id);
  assert.deepEqual(loaded.session.store, loaded.session.beforeTurn?.state.store);
  assert.deepEqual(loaded.session.store.variables.people[1], { id: 'shen', kind: 'male_npc', name: '沈衡' });
  assert.deepEqual(loaded.session.store.variables.relationships, memory.relationships);
  const store = new MainlineStore(settings, loaded.session.store);
  const read = (path: string) => store.execute(toolCall('read', { path }), () => 0).value;
  assert.equal(read('player.health'), initialProfile.health);
  assert.equal(read('custom.player.health'), 11);
  await saveMainlineProgress(loaded);
  const saved = JSON.parse(storage.getItem(key)!);
  assert.equal('memory' in saved.session.store, false);
  assert.deepEqual(saved.session.beforeTurn.state.store.variables, loaded.session.store.variables);
});

test('全图包含间接关系、双向箭头、无关的独立人物，删边后不会遗留旧连线', () => {
  const { store, run } = game();
  const isolated = { path: 'characters.liu', fields: { kind: 'male_npc', name: '刘卿' } };
  const reverse = { path: 'relationships.reverse', fields: { kind: 'attitude', fromId: 'yun', toId: 'shen', notes: '敬重' } };
  assert.ok(run('write', { changes: [minister, doctor, isolated, role, relation, reverse] }).ok);
  const render = () => layoutRelationshipGraph(store.snapshot().variables, 'player');
  const graph = render();
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.adjacency.get('liu')!.size, 0);
  assert.equal(graph.adjacency.get('yun')!.size, 1);
  assert.equal(new Set(graph.edges.map((edge) => edge.path)).size, 3);
  assert.ok(graph.edges.every((edge) => edge.length > 0 && !/NaN|Infinity/.test(edge.path)));
  assert.ok(run('delete', { path: role.path }).ok);
  assert.equal(render().edges.length, 2);
  assert.equal(render().neighbors.size, 0);
});
