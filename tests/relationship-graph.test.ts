import assert from 'node:assert/strict';
import test from 'node:test';
import { MainlineMemory } from '../src/lib/mainline-memory';
import { layoutRelationshipGraph, personNodeHeight, personNodeWidth } from '../src/lib/relationship-graph';
import { settings } from './fixtures';

const people = new MainlineMemory(settings).snapshot().people;

test('关系图在支持的人物数量内保留不重叠的节点和可见连线', () => {
  const neighbors = Array.from({ length: 149 }, (_, index) => ({
    id: `npc_${index}`, kind: 'male_npc' as const, name: `人物 ${index}`,
  }));
  for (let count = 0; count <= neighbors.length; count++) {
    const included = neighbors.slice(0, count);
    const relationships = included.map(({ id }) => ({
      id, kind: 'role' as const, fromId: id, toId: 'player', label: '臣属',
    }));
    const { nodes, edges, width, height } = layoutRelationshipGraph({
      version: 1, people: [...people, ...included], relationships,
    }, 'player');

    assert.equal(nodes.length, count + 1);
    assert.equal(edges.length, count);
    assert.ok(edges.every(({ length }) => length > 0));
    for (const [index, a] of nodes.entries()) {
      assert.ok(Math.abs(a.x) + personNodeWidth / 2 <= width / 2);
      assert.ok(Math.abs(a.y) + personNodeHeight / 2 <= height / 2);
      for (const b of nodes.slice(index + 1)) {
        assert.ok(Math.abs(a.x - b.x) >= personNodeWidth || Math.abs(a.y - b.y) >= personNodeHeight,
          `${count} 条关系中的 ${a.id} 和 ${b.id} 重叠`);
      }
    }
  }
});
