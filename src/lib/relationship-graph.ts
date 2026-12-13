import type { MainlineMemoryState } from './mainline-memory';

export const personNodeWidth = 92;
export const personNodeHeight = 46;

export function layoutRelationshipGraph(memory: MainlineMemoryState, centerId: string) {
  const neighbors = new Map<string, MainlineMemoryState['relationships']>();
  for (const relationship of memory.relationships) {
    const { fromId, toId } = relationship;
    const otherId = fromId === centerId ? toId : toId === centerId ? fromId : undefined;
    if (!otherId) continue;
    const group = neighbors.get(otherId);
    if (group) group.push(relationship);
    else neighbors.set(otherId, [relationship]);
  }

  const nodes = [{ id: centerId, x: 0, y: 0 }];
  const ids = [...neighbors.keys()];
  let start = 0;
  for (let ring = 1; start < ids.length; ring++) {
    const count = Math.min(ring * 8, ids.length - start);
    const startAngle = count <= 2 ? 0 : -Math.PI / 2;
    // Size the outer rings in node widths and heights to leave room between adjacent cards.
    const horizontalRadius = ring === 1 ? (count <= 6 ? 120 : 134) : ring * personNodeWidth * 2;
    const verticalRadius = ring === 1 ? 88 : ring * personNodeHeight * 2;
    for (let index = 0; index < count; index++) {
      const angle = startAngle + index * 2 * Math.PI / count;
      nodes.push({ id: ids[start + index], x: Math.cos(angle) * horizontalRadius, y: Math.sin(angle) * verticalRadius });
    }
    start += count;
  }

  const edges = nodes.slice(1).flatMap(({ id, x, y }) => {
    const group = neighbors.get(id)!;
    const distance = Math.hypot(x, y);
    const dx = x / distance;
    const dy = y / distance;
    const inset = Math.min(personNodeWidth / 2 / Math.abs(dx), personNodeHeight / 2 / Math.abs(dy)) + 5;
    const angle = Math.atan2(y, x);
    return group.map((relationship, index) => {
      const spacing = Math.min(7, 22 / Math.max(1, group.length - 1));
      const offset = (index - (group.length - 1) / 2) * spacing;
      return {
        relationship, otherId: id, angle,
        x: dx * inset - dy * offset,
        y: dy * inset + dx * offset,
        length: distance - 2 * inset,
      };
    });
  });

  return {
    nodes, edges, neighbors,
    width: Math.max(144, Math.ceil(Math.max(...nodes.map(({ x }) => Math.abs(x))) * 2 + personNodeWidth + 24)),
    height: Math.max(244, Math.ceil(Math.max(...nodes.map(({ y }) => Math.abs(y))) * 2 + personNodeHeight + 24)),
  };
}
