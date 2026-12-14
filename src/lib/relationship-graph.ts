import type { MainlineMemoryState } from './mainline-memory';

export const personNodeWidth = 92;
export const personNodeHeight = 46;
type Node = { id: string; x: number; y: number };
type Link = MainlineMemoryState['relationships'][number];

// Clip each end independently so arrowheads stop at the destination card.
function endpoint(node: Node, toward: Node) {
  const dx = toward.x - node.x;
  const dy = toward.y - node.y;
  const t = Math.min((personNodeWidth / 2 + 3) / Math.abs(dx), (personNodeHeight / 2 + 3) / Math.abs(dy));
  return { x: node.x + t * dx, y: node.y + t * dy };
}

function layoutLinks(group: Link[], nodes: Node[], positions: Map<string, Node>) {
  const first = positions.get(group[0].fromId)!;
  const second = positions.get(group[0].toId)!;
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const distance = Math.hypot(dx, dy);
  const nx = -dy / distance;
  const ny = dx / distance;
  // Bend past intervening cards, particularly when two NPCs sit opposite the player.
  const blocked = nodes.some((node) => {
    const x = node.x - first.x;
    const y = node.y - first.y;
    const along = (x * dx + y * dy) / distance;
    return along > 0 && along < distance && Math.abs(x * nx + y * ny) <
      (Math.abs(nx) * personNodeWidth + Math.abs(ny) * personNodeHeight) / 2 + 4;
  });
  const bend = blocked ? Math.abs(nx) * personNodeWidth + Math.abs(ny) * personNodeHeight + 48 : 0;
  return group.map((relationship, index) => {
    const offset = bend + (index - (group.length - 1) / 2) * Math.min(22, 80 / group.length);
    const control = { id: '', x: (first.x + second.x) / 2 + nx * offset, y: (first.y + second.y) / 2 + ny * offset };
    const start = endpoint(positions.get(relationship.fromId)!, control);
    const end = endpoint(positions.get(relationship.toId)!, control);
    return { relationship, length: Math.hypot(end.x - start.x, end.y - start.y),
      path: `M${start.x} ${start.y} Q${control.x} ${control.y} ${end.x} ${end.y}` };
  });
}

export function layoutRelationshipGraph(memory: MainlineMemoryState, centerId: string) {
  const neighbors = new Map<string, Link[]>();
  const adjacency = new Map(memory.people.map(({ id }) => [id, new Set<string>()]));
  const pairs = new Map<string, Link[]>();
  for (const relationship of memory.relationships) {
    const { fromId, toId } = relationship;
    adjacency.get(fromId)!.add(toId);
    adjacency.get(toId)!.add(fromId);
    const pair = [fromId, toId].sort().join(':');
    const group = pairs.get(pair) ?? [];
    group.push(relationship);
    pairs.set(pair, group);
    if (fromId === centerId || toId === centerId) neighbors.set(fromId === centerId ? toId : fromId, group);
  }

  // Keep direct contacts close, then include other connected groups and isolated records.
  const ordered = new Set([centerId]);
  for (const id of ordered) for (const next of adjacency.get(id)!) ordered.add(next);
  for (const [id, contacts] of adjacency) if (contacts.size) ordered.add(id);
  for (const id of adjacency.keys()) ordered.add(id);
  const nodes: Node[] = [{ id: centerId, x: 0, y: 0 }];
  const ids = [...ordered].slice(1);
  for (let start = 0, ring = 1; start < ids.length; ring++) {
    const count = Math.min(ring * 8, ids.length - start);
    const startAngle = count <= 2 ? 0 : -Math.PI / 2;
    const horizontalRadius = ring === 1 ? (count <= 6 ? 120 : 144) : ring * personNodeWidth * 2;
    const verticalRadius = ring === 1 ? 98 : ring * personNodeHeight * 2;
    for (let index = 0; index < count; index++) {
      const angle = startAngle + index * 2 * Math.PI / count;
      nodes.push({ id: ids[start + index], x: Math.cos(angle) * horizontalRadius, y: Math.sin(angle) * verticalRadius });
    }
    start += count;
  }
  const positions = new Map(nodes.map((node) => [node.id, node]));
  const edges = [...pairs.values()].flatMap((group) => layoutLinks(group, nodes, positions));
  return {
    nodes, edges, neighbors, adjacency,
    width: Math.max(144, Math.ceil(Math.max(...nodes.map(({ x }) => Math.abs(x))) * 2 + personNodeWidth + 36)),
    height: Math.max(244, Math.ceil(Math.max(...nodes.map(({ y }) => Math.abs(y))) * 2 + personNodeHeight + 48)),
  };
}
