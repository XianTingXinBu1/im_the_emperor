import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMainlineMemoryState, MainlineMemory, memoryUpdateProperties } from '../src/lib/mainline-memory';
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
    id: 'shen', kind: 'male_npc', name: '沈清', health: 65, socialIdentity: '户部尚书', spouseIds: ['yun'],
  });
  const relationHit = search(memory, { target: 'relationship', personId: 'player', query: '赈灾' });
  assert.deepEqual(relationHit.rows, [['relationship', 'trust', '对赈灾账册有疑虑', 'shen', 'player']]);
  assert.deepEqual(read(memory, 'relationship', relationHit.rows[0][1]), { id: 'trust', ...trust.fields });
  assert.deepEqual(read(memory, 'person', 'yun'), { id: 'yun', ...physician.fields, spouseIds: ['shen'] });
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
    person('shen', { weight: 3 }),
    person('shen', { personality: '谨慎' }),
    person('extra', { kind: 'player', name: settings.userName }),
    relation('dangling', { kind: 'spouse', fromId: 'shen', toId: 'unknown' }),
    relation('self', { kind: 'spouse', fromId: 'shen', toId: 'shen' }),
  ]) {
    assert.equal(update(memory, physician, change).ok, false);
    assert.deepEqual(memory.snapshot(), before);
  }
  assert.equal(parseMainlineMemoryState({ ...before, relationships: [{ id: 'dangling', kind: 'spouse', fromId: 'player', toId: 'unknown' }] }, settings), undefined);
  assert.deepEqual(parseMainlineMemoryState(JSON.parse(JSON.stringify(before)), settings), before);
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

test('人物查询可按 ID、姓名或称谓匹配，列出同名候选和缺失项', () => {
  const memory = new MainlineMemory(settings);
  assert.ok(update(memory, minister, physician, person('namesake', { kind: 'male_npc', name: '沈卿' })).ok);
  const before = memory.snapshot();
  assert.deepEqual(memory.findScenePeople(['player', settings.userName, '户部尚书', ' SHEN ', '李芸', '沈卿', '新来的人']), {
    ok: true, ids: ['player', 'shen', 'yun'], missing: ['新来的人'],
    ambiguous: [{ reference: '沈卿', ids: ['shen', 'namesake'], total: 2 }],
  });
  assert.deepEqual(memory.snapshot(), before);
});

test('人物搜索可翻页，读取档案和关系不会改变存档', () => {
  const memory = new MainlineMemory(settings);
  const extras = Array.from({ length: 8 }, (_, index) =>
    person('npc_' + index, { kind: 'male_npc', name: '百姓' + index }));
  assert.ok(update(memory, minister, physician, marriage, ...extras).ok);
  memory.advanceTurn();
  const before = memory.snapshot();
  const first = search(memory, { target: 'person' });
  assert.equal(first.rows.length, 8);
  assert.equal(first.nextOffset, 8);
  const second = search(memory, { target: 'person', offset: first.nextOffset });
  assert.deepEqual(second.rows.map((row) => row[1]), ['npc_5', 'npc_6', 'npc_7']);
  assert.equal(second.nextOffset, null);
  read(memory, 'person', 'shen');
  read(memory, 'relationship', 'marriage');
  assert.deepEqual(memory.snapshot(), before);
});
