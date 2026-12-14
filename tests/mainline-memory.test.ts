import assert from 'node:assert/strict';
import test from 'node:test';
import { isMainlineMemoryState, MainlineMemory, memoryUpdateProperties } from '../src/lib/mainline-memory';
import { settings } from './fixtures';

function person(id: string, fields: object) {
  return { target: 'person', id, fields };
}

function relation(id: string, fields: object) {
  return { target: 'relationship', id, fields };
}

const minister = person('shen', { kind: 'male_npc', name: '沈卿', health: 76, socialIdentity: '户部尚书' });
const physician = person('yun', { kind: 'female_npc', name: '李芸', age: 29, personality: '谨慎' });
const marriage = relation('marriage', { kind: 'spouse', fromId: 'yun', toId: 'shen' });
const trust = relation('trust', { kind: 'attitude', fromId: 'shen', toId: 'player', notes: '对赈灾账册有疑虑' });

function update(memory: MainlineMemory, ...changes: object[]) {
  return memory.execute('memory_update', { changes }, false);
}

function search(memory: MainlineMemory, args: object) {
  const result = memory.execute('memory_search', args, false);
  assert.ok(result.ok && 'rows' in result);
  return result;
}

function read(memory: MainlineMemory, target: 'person' | 'relationship', id: string) {
  const result = memory.execute('memory_read', { target, id }, false);
  assert.ok(result.ok && 'value' in result);
  return result.value;
}

test('人物改名沿用稳定 ID，搜索结果可读取原档案和关系', () => {
  const memory = new MainlineMemory(settings);
  assert.ok(update(memory, marriage, trust, minister, physician).ok);
  assert.ok(update(memory, person('shen', { name: '沈清', health: 65 })).ok);
  const hit = search(memory, { target: 'person', query: '户部' });
  assert.deepEqual(hit.rows, [['person', 'shen', '户部尚书', null, null]]);
  assert.deepEqual(read(memory, 'person', hit.rows[0][1]), {
    id: 'shen', kind: 'male_npc', name: '沈清', health: 65, socialIdentity: '户部尚书', weight: 3, lastActiveTurn: 0, spouseIds: ['yun'],
  });
  const relationHit = search(memory, { target: 'relationship', personId: 'player', query: '赈灾' });
  assert.deepEqual(relationHit.rows, [['relationship', 'trust', '对赈灾账册有疑虑', 'shen', 'player']]);
  assert.deepEqual(read(memory, 'relationship', relationHit.rows[0][1]), { id: 'trust', ...trust.fields });
  assert.deepEqual(read(memory, 'person', 'yun'), { id: 'yun', ...physician.fields, weight: 3, lastActiveTurn: 0, spouseIds: ['shen'] });
  assert.deepEqual(search(memory, { target: 'relationship', personId: 'shen' }).rows.map((row) => row[1]), ['marriage', 'trust']);
});

test('双向关系去重，两个方向的态度独立，解除配偶关系会更新双方档案', () => {
  const memory = new MainlineMemory(settings);
  assert.ok(update(memory, marriage, trust, minister, physician).ok);
  const opposite = relation('caution', { kind: 'attitude', fromId: 'player', toId: 'shen', notes: '对沈清有所戒备' });
  assert.ok(update(memory, opposite).ok);
  const duplicate = update(memory, relation('another', { kind: 'spouse', fromId: 'shen', toId: 'yun' }));
  assert.ok(!duplicate.ok);
  assert.match(duplicate.error, /关系重复/);
  assert.deepEqual(search(memory, { target: 'relationship', personId: 'player' }).rows.map((row) => row[1]), ['trust', 'caution']);
  assert.ok(update(memory, { target: 'relationship', id: 'marriage', remove: true }).ok);
  for (const id of ['shen', 'yun']) {
    const entry = read(memory, 'person', id);
    assert.ok('spouseIds' in entry);
    assert.deepEqual(entry.spouseIds, []);
  }
});

test('字段、关系或主角身份校验失败时，整批保持原样', () => {
  const memory = new MainlineMemory(settings);
  assert.ok(update(memory, minister).ok);
  const before = memory.snapshot();
  for (const change of [
    person('player', { name: '临时名字' }),
    person('shen', { kind: 'female_npc' }),
    person('shen', { health: '70' }),
    person('shen', { health: 101 }),
    person('player', { weight: 4 }),
    person('shen', { lastActiveTurn: 0 }),
    ...[0, 6, 2.5, '3', null].map((weight) => person('shen', { weight })),
    person('shen', { personality: '谨慎' }),
    person('extra', { kind: 'player', name: settings.userName }),
    relation('dangling', { kind: 'spouse', fromId: 'shen', toId: 'unknown' }),
    relation('self', { kind: 'spouse', fromId: 'shen', toId: 'shen' }),
  ]) {
    assert.equal(update(memory, physician, change).ok, false);
    assert.deepEqual(memory.snapshot(), before);
  }
  assert.equal(isMainlineMemoryState({ ...before, relationships: [{ id: 'dangling', kind: 'spouse', fromId: 'player', toId: 'unknown' }] }, settings), false);
  assert.equal(isMainlineMemoryState(JSON.parse(JSON.stringify(before)), settings), true);
});

test('私密字段按存档设置和已填写年龄校验，工具只声明已启用的字段', () => {
  const privateFields = memoryUpdateProperties(true).changes.items.properties.fields.properties;
  const regularFields = memoryUpdateProperties(false).changes.items.properties.fields.properties;
  assert.equal(Object.hasOwn(privateFields, 'cupSize'), true);
  assert.equal(Object.hasOwn(regularFields, 'cupSize'), false);
  for (const [nsfw, age, allowed] of [[false, 25, false], [true, 17, false], [true, null, false], [true, 25, true]] as const) {
    const memory = new MainlineMemory({ ...settings, nsfw });
    assert.equal(update(memory, person('yun', { ...physician.fields, age, cupSize: 'B' })).ok, allowed);
  }
});

test('开场简表包含全部活跃人物及关系，搜索仍可翻页', () => {
  const memory = new MainlineMemory(settings);
  const extras = Array.from({ length: 8 }, (_, index) =>
    person('npc_' + index, { kind: 'male_npc', name: '百姓' + index }));
  assert.ok(update(memory, minister, physician, ...extras).ok);
  assert.ok(update(memory, marriage, trust, ...extras.map(({ id }) =>
    relation('link_' + id, { kind: 'role', fromId: id, toId: 'player', label: '臣民' }))).ok);
  const { people, relationships } = memory.openingTable();
  assert.deepEqual(people.rows.map(([id]) => id), ['player', 'shen', 'yun', ...extras.map(({ id }) => id)]);
  assert.equal(people.rows[2][people.columns.indexOf('personality')], '谨慎');
  assert.equal(people.rows[1][people.columns.indexOf('weight')], 3);
  assert.equal(relationships.rows.length, 10);
  const first = search(memory, { target: 'person' });
  assert.equal(first.rows.length, 8);
  assert.equal(first.nextOffset, 8);
  const second = search(memory, { target: 'person', offset: first.nextOffset });
  assert.deepEqual(second.rows.map((row) => row[1]), ['npc_5', 'npc_6', 'npc_7']);
  assert.equal(second.nextOffset, null);
});

test('按权重保留完整回合，归档可查询，搜索和只读访问不延长保留期', () => {
  const memory = new MainlineMemory(settings);
  const limits = [3, 6, 12, 24, 48];
  const npcs = limits.map((_, i) => person('npc_' + i, { kind: 'male_npc', name: '侍臣' + i, weight: i + 1 }));
  assert.ok(update(memory, ...npcs, relation('friends', { kind: 'bond', fromId: 'npc_0', toId: 'npc_1', label: '同窗' })).ok);
  for (let turn = 1; turn <= 49; turn++) {
    memory.advanceTurn();
    const table = memory.openingTable();
    assert.deepEqual(table.people.rows.map(([id]) => id), ['player', ...npcs.filter((_, i) => turn <= limits[i]).map(({ id }) => id)]);
    assert.equal(table.relationships.rows.length, turn <= 3 ? 1 : 0);
  }
  const archived = memory.snapshot();
  assert.equal(search(memory, { query: '侍臣', target: 'person' }).rows.length, 5);
  assert.ok(memory.execute('memory_read', { target: 'relationship', id: 'friends' }, true).ok);
  assert.ok(memory.execute('memory_read', { target: 'person', id: 'npc_0' }, true).ok);
  assert.equal(update(memory, person('npc_0', { weight: 5 }), person('npc_1', { weight: 6 })).ok, false);
  assert.deepEqual(memory.snapshot(), archived);
  read(memory, 'relationship', 'friends');
  assert.equal(memory.openingTable().relationships.rows.length, 1);
  read(memory, 'person', 'npc_2');
  assert.ok(update(memory, person('npc_3', { weight: 1 })).ok);
  assert.equal(memory.openingTable().people.rows.length, 5);
  assert.deepEqual(archived.people[1], { id: 'npc_0', ...npcs[0].fields, lastActiveTurn: 0 });
  const restored = new MainlineMemory(settings, JSON.parse(JSON.stringify(memory.snapshot())));
  assert.deepEqual(restored.openingTable(), memory.openingTable());
});

test('旧人物默认权重为 3，存档拒绝无效权重和未来的活跃时间', () => {
  const legacy = { ...new MainlineMemory(settings).snapshot(), turn: undefined };
  legacy.people.push({ id: 'shen', kind: 'male_npc', name: '沈卿' });
  assert.ok(isMainlineMemoryState(legacy, settings));
  const memory = new MainlineMemory(settings, legacy);
  assert.deepEqual(memory.snapshot().people[1], { ...legacy.people[1], weight: 3, lastActiveTurn: 0 });
  for (const invalid of [{ weight: 0 }, { lastActiveTurn: -1 }, { lastActiveTurn: 1 }]) {
    assert.equal(isMainlineMemoryState({ ...legacy, people: [legacy.people[0], { ...legacy.people[1], ...invalid }] }, settings), false);
  }
  for (const turn of [-1, '1', 1.5, null]) assert.equal(isMainlineMemoryState({ ...legacy, turn }, settings), false);
});

test('满容量简表保留全部活跃人物，限制转义后体积且不修改原始关系', () => {
  const state = new MainlineMemory(settings).snapshot();
  const description = '性格'.repeat(300);
  for (let i = 1; i < 150; i++) state.people.push({
    id: String(i).padStart(48, 'n'), kind: 'female_npc', name: '宫人' + i, personality: description, status: description,
  });
  for (let i = 0; i < 400; i++) state.relationships.push({
    id: String(i).padStart(48, 'r'), kind: 'role', fromId: state.people[1 + i % 149].id, toId: 'player',
    label: '职务' + i, notes: description,
  });
  assert.ok(isMainlineMemoryState(state, settings));
  const memory = new MainlineMemory(settings, state);
  const table = memory.openingTable();
  assert.equal(table.people.rows.length, 150);
  assert.ok(table.relationships.omitted > 0);
  assert.equal(table.relationships.rows.length + table.relationships.omitted, 400);
  assert.ok(JSON.stringify(JSON.stringify(table)).length <= 48_000);
  assert.deepEqual(memory.snapshot().relationships, state.relationships);
});
