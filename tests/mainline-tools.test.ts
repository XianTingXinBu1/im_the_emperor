import assert from 'node:assert/strict';
import test from 'node:test';
import { maxMessageLength } from '../src/lib/llm';
import { createMainlineMemory } from '../src/lib/mainline-memory';
import { MainlineStore } from '../src/lib/mainline-tools';
import { settings, toolCall } from './fixtures';

const jsonValues = [
  ['number', 65, 70.5],
  ['string', '65', '70'],
  ['boolean', true, false],
  ['object', {}, { health: 70 }],
  ['array', [], [70]],
  ['null', null, null],
] as const;

function neverPublish(): never {
  assert.fail('该工具调用不应发布正文');
}

for (const [type, first, next] of jsonValues) {
  test(`变量 ${type} 可同类型覆写，并拒绝其余 JSON 类型`, () => {
    const store = new MainlineStore(settings);
    const write = (value: unknown) => store.execute(
      toolCall('write', { path: 'custom.health', value: JSON.stringify(value) }), neverPublish,
    );
    assert.equal(write(first).ok, true);
    assert.equal(write(next).ok, true);
    for (const [otherType, value] of jsonValues) {
      if (otherType === type) continue;
      const result = write(value);
      assert.equal(result.ok, false);
      assert.ok('code' in result);
      assert.equal(result.code, 'variable_type_mismatch');
      assert.equal(result.expectedType, type);
      assert.equal(result.receivedType, otherType);
    }
    assert.deepEqual(store.execute(toolCall('read', { path: 'custom.health' }), neverPublish), {
      ok: true, value: next,
    });
  });
}

test('旧存档沿用已存值的类型，变量删除后可以用新类型重建', () => {
  const store = new MainlineStore(settings, { drafts: [], variables: { ...createMainlineMemory(settings), custom: [['health', '65']] } });
  const target = { path: 'custom.health' };
  assert.equal(store.execute(toolCall('write', { ...target, value: '未知' }), neverPublish).ok, false);
  const mismatch = store.execute(toolCall('write', { ...target, value: '"未知"' }), neverPublish);
  assert.ok('code' in mismatch);
  assert.equal(mismatch.code, 'variable_type_mismatch');
  assert.deepEqual(store.snapshot().variables.custom, [['health', '65']]);
  assert.equal(store.execute(toolCall('delete', target), neverPublish).ok, true);
  assert.equal(store.execute(toolCall('read', target), neverPublish).ok, false);
  assert.equal(store.execute(toolCall('write', { ...target, value: '"未知"' }), neverPublish).ok, true);
});

test('正文发布要求确认本段人物，查无档案时引导建档并重新确认', () => {
  const store = new MainlineStore(settings);
  const run = (name: string, args: object, publish = neverPublish as () => number) => store.execute(toolCall(name, args), publish);
  assert.ok(run('write', { kind: 'draft', key: 'scene', value: '李芸进门。' }).ok);
  assert.ok(run('write', { kind: 'draft', key: 'other', value: '雨停了。' }).ok);
  const confirm = (people: unknown) => run('scene_participants', { key: 'scene', people });
  const show = { key: 'scene' };
  assert.equal(run('show_text', { ...show, participantIds: ['player'] }).code, 'scene_participants_required');
  for (const people of ['李芸', [''], [1]]) assert.equal(confirm(people).ok, false);
  const missing = confirm(['player', '李芸']);
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? '', /write.*characters/);
  assert.deepEqual(missing.ids, ['player']);
  assert.deepEqual(missing.missing, ['李芸']);
  assert.equal(run('show_text', show).code, 'scene_participants_required');

  assert.ok(run('write', { path: 'characters.yun', fields: { kind: 'female_npc', name: '李芸' } }).ok);
  assert.equal(run('show_text', show).code, 'scene_participants_required');
  assert.deepEqual(confirm(['player', '李芸']), { ok: true, ids: ['player', 'yun'] });
  assert.equal(run('show_text', { key: 'other' }).code, 'scene_participants_required');
  assert.ok(run('show_text', show, () => 1).ok);
  assert.equal(run('show_text', show).code, 'scene_participants_required');
  assert.deepEqual(confirm([]), { ok: true, ids: [] });
  assert.ok(run('show_text', show, () => 2).ok);
});

test('草稿保存纯文本，发布只计 Unicode 字母和数字', () => {
  const store = new MainlineStore({ ...settings, minLength: 3 });
  const target = { kind: 'draft', key: 'scene' };
  const show = toolCall('show_text', { key: target.key });
  assert.equal(store.execute(show, neverPublish).ok, false);
  assert.equal(store.execute(toolCall('write', { ...target, value: '「雨1！🌧」' }), neverPublish).ok, true);
  assert.ok(store.execute(toolCall('scene_participants', { key: target.key, people: [] }), neverPublish).ok);
  const short = store.execute(show, neverPublish);
  assert.ok('code' in short);
  assert.equal(short.code, 'text_too_short');
  assert.equal(short.actualLength, 2);

  const content = '「雨1𠀀！🌧」';
  assert.equal(store.execute(toolCall('write', { ...target, value: content }), neverPublish).ok, true);
  assert.equal(store.execute(toolCall('write', { ...target, value: '雨'.repeat(maxMessageLength + 1) }), neverPublish).ok, false);
  assert.deepEqual(store.execute(show, (published) => {
    assert.equal(published, content);
    return 4;
  }), { ok: true, draftId: 'scene', textNumber: 4 });
});
