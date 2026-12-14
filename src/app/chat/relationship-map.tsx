import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { npcActivity, type MainlineMemoryState } from '../../lib/mainline-memory';
import { layoutRelationshipGraph, personNodeHeight, personNodeWidth } from '../../lib/relationship-graph';
import { Icon } from '../ui-icon';
import styles from './relationship-map.module.css';

type Person = MainlineMemoryState['people'][number];

const personKinds = { player: '主角', female_npc: '女性角色', male_npc: '男性角色' };
const relationshipKinds = {
  spouse: { label: '配偶', directed: false },
  role: { label: '身份', directed: true },
  bond: { label: '交情', directed: false },
  attitude: { label: '态度', directed: true },
};

const profileFields = [
  ['socialIdentity', '社会身份'], ['age', '年龄', ' 岁'], ['lifespan', '预计寿命', ' 岁'],
  ['heightCm', '身高', ' 厘米'], ['health', '健康度', ' / 100'], ['status', '状态'],
  ['personality', '性格'], ['appearance', '外貌'], ['speechStyle', '说话风格'],
  ['penisLengthCm', '阴茎长度', ' 厘米'], ['penisState', '阴茎状态'], ['lastEjaculationMinute', '上次射精时间', ' 分钟（自开局）'],
  ['cupSize', '罩杯'], ['breastsDescription', '胸部描述'], ['genitalsDescription', '生殖器描述'],
  ['legsDescription', '腿部描述'], ['feetDescription', '足部描述'], ['genitalsState', '生殖器状态'],
] as const;

export function RelationshipMap({ memory }: { memory: MainlineMemoryState }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <Icon name="people" />人物关系
      </button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={() => setOpen(false)}>
        <header className={styles.header}>
          <h2 id={titleId}>人物关系</h2>
          <button type="button" className={styles.control} onClick={() => dialog.current?.close()}>关闭</button>
        </header>
        {open && <RelationshipMapContents memory={memory} />}
      </dialog>
    </>
  );
}

function RelationshipMapContents({ memory }: { memory: MainlineMemoryState }) {
  const arrowId = useId();
  const player = memory.people.find(({ kind }) => kind === 'player')!;
  const [centerId, setCenterId] = useState(player.id);
  const [selectedId, setSelectedId] = useState(player.id);
  const viewport = useRef<HTMLDivElement>(null);
  const profile = useRef<HTMLElement>(null);
  const people = useMemo(() => new Map(memory.people.map((person) => [person.id, person])), [memory.people]);
  const duplicateNames = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { name } of people.values()) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  }, [people]);
  const center = people.get(centerId) ?? player;
  const selected = people.get(selectedId) ?? center;
  const activity = selected.kind === 'player' ? undefined : npcActivity(selected, memory.turn);
  const graph = useMemo(() => layoutRelationshipGraph(memory, center.id), [memory, center.id]);
  const { width, height } = graph;
  const relationships = memory.relationships.filter(({ fromId, toId }) => fromId === selected.id || toId === selected.id);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (area) area.scrollTo((area.scrollWidth - area.clientWidth) / 2, (area.scrollHeight - area.clientHeight) / 2);
  }, [center.id, width, height]);

  useLayoutEffect(() => {
    if (profile.current) profile.current.scrollTop = 0;
  }, [selected.id]);

  const selectedNode = graph.nodes.find(({ id }) => id === selected.id);
  useLayoutEffect(() => {
    const area = viewport.current;
    const node = area?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!area || !node) return;
    const bounds = area.getBoundingClientRect();
    const selectedBounds = node.getBoundingClientRect();
    const left = Math.min(0, selectedBounds.left - bounds.left) + Math.max(0, selectedBounds.right - bounds.left - area.clientWidth);
    const top = Math.min(0, selectedBounds.top - bounds.top) + Math.max(0, selectedBounds.bottom - bounds.top - area.clientHeight);
    if (left || top) area.scrollBy(left, top);
  }, [selected.id, center.id, width, height, selectedNode?.x, selectedNode?.y]);

  function centerOn(id: string) {
    viewport.current?.focus({ preventScroll: true });
    setCenterId(id);
    setSelectedId(id);
  }

  function selectPerson(id: string) {
    setSelectedId(id);

  }

  function displayName(person: Person) {
    return duplicateNames.has(person.name) ? `${person.name}（${person.id}）` : person.name;
  }

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.picker}>
          <span>查看人物</span>
          <select value={selected.id} onChange={(event) => selectPerson(event.currentTarget.value)}>
            {memory.people.map((person) => <option key={person.id} value={person.id}>
              {displayName(person)}{person.kind !== 'player' && npcActivity(person, memory.turn).archived ? '（已归档）' : ''}
            </option>)}
          </select>
        </label>
        <button
          type="button"
          className={styles.control}
          disabled={center.id === player.id && selected.id === player.id}
          onClick={() => centerOn(player.id)}
        >
          回到主角
        </button>
      </div>
      <div className={styles.content}>
        <section className={styles.graph} aria-label={`${center.name}为中心的全体人物关系图`}>
          <div className={styles.legend} aria-label="关系类别">
            <span aria-live="polite">{graph.nodes.length} 人 · {graph.edges.length} 条关系</span>
            {Object.entries(relationshipKinds).map(([kind, { label, directed }]) => (
              <span key={kind} className={styles.legendItem}>
                <i className={styles.legendLine} data-kind={kind} data-direction={directed ? 'out' : undefined} aria-hidden="true" />
                {label}
              </span>
            ))}
          </div>
          <div ref={viewport} className={styles.viewport} tabIndex={0} role="region" aria-label="人物节点，可滚动查看">
            <div className={styles.plot} style={{ width, height }}>
              <div className={styles.origin}>
                <svg className={styles.links} width={width} height={height} viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`} aria-hidden="true">
                  <defs>
                    {(['role', 'attitude'] as const).map((kind) => (
                      <marker key={kind} id={arrowId + kind} markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                        <path className={styles.arrow} data-kind={kind} d="M0 0 L8 4 L0 8 Z" />
                      </marker>
                    ))}
                  </defs>
                  {graph.edges.map(({ relationship: link, path }) => (
                    <path key={link.id} className={styles.edge} data-kind={link.kind} d={path}
                      data-dimmed={selected.id !== center.id && selected.id !== link.fromId && selected.id !== link.toId}
                      markerEnd={relationshipKinds[link.kind].directed ? `url(#${arrowId + link.kind})` : undefined} />
                  ))}
                </svg>
                {graph.nodes.map(({ id, x, y }) => {
                  const person = people.get(id)!;
                  const links = graph.neighbors.get(id) ?? [];
                  const link = links[0];
                  const subtitle = id === center.id ? '当前中心' : !links.length
                    ? (graph.adjacency.get(id)?.size ? '其他关系' : '未连线') : links.length > 1 ? `${links.length} 条关系`
                    : link.label ?? relationshipKinds[link.kind].label;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={styles.node}
                      data-center={id === center.id}
                      aria-pressed={id === selected.id}
                      aria-label={`${displayName(person)}，${subtitle}`}
                      title={displayName(person)}
                      style={{ left: x, top: y, width: personNodeWidth, height: personNodeHeight }}
                      onClick={() => selectPerson(id)}
                    >
                      <strong>{person.name}</strong>
                      <small>{subtitle}</small>
                    </button>
                  );
                })}
                {graph.nodes.length === 1 && <p className={styles.emptyGraph}>尚未建立其他人物档案。</p>}
              </div>
            </div>
          </div>
        </section>
        <section ref={profile} className={styles.profile} aria-label="人物档案" tabIndex={0}>
          <div className={styles.profileHeader}>
            <div>
              <span className={styles.personKind}>{personKinds[selected.kind]}</span>
              <h3 aria-live="polite">{displayName(selected)}</h3>
            </div>
            {selected.id !== center.id && (
              <button type="button" className={styles.control} onClick={() => centerOn(selected.id)}>设为中心</button>
            )}
          </div>
          {activity && (
            <p className={styles.empty}>
              {activity.archived ? '已归档' : '活跃'} · 权重 {activity.weight} · {activity.idleTurns} 轮未活跃 / 保留 {activity.retention} 轮
            </p>
          )}
          <PersonFields person={selected} />
          <h4>人际关系 <span>{relationships.length}</span></h4>
          {relationships.length ? (
            <ul className={styles.relationships}>
              {relationships.map(({ id, kind, fromId, toId, label, notes }) => {
                const outgoing = fromId === selected.id;
                const other = people.get(outgoing ? toId : fromId)!;
                const { label: kindLabel, directed } = relationshipKinds[kind];
                return (
                  <li key={id}>
                    <button type="button" onClick={() => selectPerson(other.id)}>{displayName(other)}</button>
                    <span className={styles.relationLabel} data-kind={kind}>
                      {directed && (outgoing ? '对其 · ' : '来自对方 · ')}{label ?? kindLabel}
                    </span>
                    {notes && <p>{notes}</p>}
                  </li>
                );
              })}
            </ul>
          ) : <p className={styles.empty}>尚未登记关系。仅填写身份或在剧情中相遇不会自动连线。</p>}
        </section>
      </div>
    </>
  );
}

function PersonFields({ person }: { person: Person }) {
  const values = new Map(Object.entries(person));
  const fields = profileFields.flatMap(([key, label, unit]) => {
    const value = values.get(key);
    return value == null ? [] : [{ key, label, value: `${value}${unit ?? ''}`, long: typeof value === 'string' }];
  });
  if (!fields.length) return <p className={styles.empty}>档案资料尚未填写。</p>;
  return (
    <dl className={styles.fields}>
      {fields.map(({ key, label, value, long }) => (
        <div key={key} data-long={long}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
