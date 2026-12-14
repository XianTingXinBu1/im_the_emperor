import { maxMessageLength } from './llm';
import { isRecord } from './mainline-protocol';
import { maxNameLength, type MainlineSettings } from './mainline-settings';

const playerId = 'player';
const idPattern = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const maxPeople = 150;
const maxRelationships = 400;
const maxChanges = 12;
const searchPageSize = 8;
export const maxPersonDescriptionLength = 600;
export const adultCharacterAge = 18;
const personKinds = ['player', 'female_npc', 'male_npc'] as const;
const relationshipKinds = ['spouse', 'role', 'bond', 'attitude'] as const;

const memoryToolNames = ['memory_search', 'memory_read', 'memory_update'] as const;
type MemoryTool = typeof memoryToolNames[number];
type MemorySettings = Pick<MainlineSettings, 'userName' | 'nsfw'>;
type FieldRule = 'age' | 'height' | 'health' | 'length' | 'minute' | 'text';

const personFields = {
  player: { age: 'age', lifespan: 'age', heightCm: 'height', health: 'health', status: 'text' },
  female_npc: {
    age: 'age', lifespan: 'age', heightCm: 'height', health: 'health', status: 'text', personality: 'text',
    appearance: 'text', speechStyle: 'text', socialIdentity: 'text',
  },
  male_npc: { age: 'age', lifespan: 'age', health: 'health', socialIdentity: 'text' },
} as const;

const adultFields = {
  player: { penisLengthCm: 'length', penisState: 'text', lastEjaculationMinute: 'minute' },
  female_npc: {
    cupSize: 'text', breastsDescription: 'text', genitalsDescription: 'text', legsDescription: 'text',
    feetDescription: 'text', genitalsState: 'text',
  },
  male_npc: {},
} as const;

const fieldSchemas: Record<FieldRule, object> = {
  age: { type: ['integer', 'null'], minimum: 0, description: '以年计，null 表示未知。' },
  height: { type: ['number', 'null'], exclusiveMinimum: 0, description: '以厘米计。' },
  health: { type: ['integer', 'null'], minimum: 0, maximum: 100 },
  length: { type: ['number', 'null'], exclusiveMinimum: 0, description: '以厘米计。' },
  minute: { type: ['integer', 'null'], minimum: 0, description: '从游戏开局起计的分钟数。' },
  text: { type: ['string', 'null'], maxLength: maxPersonDescriptionLength },
};

const memoryId = { type: 'string', pattern: idPattern.source, description: '稳定 ID，使用小写英文、数字、下划线或连字符。' };
export const scenePeople = {
  type: 'array', items: { type: 'string', maxLength: maxPersonDescriptionLength }, maxItems: maxPeople,
  description: '本段实际在场的人的姓名、明确称谓或稳定 ID。包含在场主角；场景无人时传空数组。',
};
const memoryTarget = { type: 'string', enum: ['person', 'relationship'] };

export const memorySearchProperties = {
  query: { type: 'string', maxLength: maxNameLength, description: '在人物和关系记录里匹配的关键词，省略时列出记录。' },
  target: memoryTarget,
  personId: { ...memoryId, description: '只查指定人物或涉及该人物的关系。' },
  offset: { type: 'integer', minimum: 0, description: '继续翻页时填上次结果的 nextOffset。' },
};
export const memoryReadProperties = { target: memoryTarget, id: memoryId };
export function memoryUpdateProperties(nsfw: boolean) {
  const fieldGroups: Record<string, FieldRule>[] = [...Object.values(personFields), ...(nsfw ? Object.values(adultFields) : [])];
  const editableFields = Object.fromEntries(fieldGroups.flatMap((fields) =>
    Object.entries(fields).map(([name, rule]) => [name, fieldSchemas[rule]]),
  ));
  return {
    changes: {
      type: 'array', minItems: 1, maxItems: maxChanges,
      items: {
        type: 'object', required: ['target', 'id'], additionalProperties: false,
        properties: {
          ...memoryReadProperties,
          remove: { type: 'boolean', description: '传 true 删除已有关系，此时省略 fields。' },
          fields: {
            type: 'object', additionalProperties: false,
            description: '只填需要修改的字段。新 NPC 须填 kind 和 name。新关系须填 kind、fromId 和 toId。',
            properties: {
              ...editableFields,
              kind: { type: 'string', enum: [...personKinds, ...relationshipKinds] },
              name: { type: 'string', maxLength: maxNameLength },
              fromId: memoryId,
              toId: memoryId,
              label: { type: ['string', 'null'], maxLength: maxNameLength, description: '身份或交情名称，role 和 bond 必填。' },
              notes: { ...fieldSchemas.text, description: '关系或态度的详情。attitude 必填。' },
            },
          },
        },
      },
    },
  };
}

type PersonKind = typeof personKinds[number];
type Fields<T> = { [K in keyof T]?: (T[K] extends 'text' ? string : number) | null };
type Person = {
  [K in PersonKind]: { id: string; kind: K; name: string } & Fields<typeof personFields[K] & typeof adultFields[K]>
}[PersonKind];

type RelationshipKind = typeof relationshipKinds[number];
type Relationship = {
  id: string;
  kind: RelationshipKind;
  fromId: string;
  toId: string;
  label?: string | null;
  notes?: string | null;
};

export type MainlineMemoryState = { version: 1; turn?: number; people: Person[]; relationships: Relationship[] };

export type PlayerInitialProfile = Fields<typeof personFields.player>;

const initialProfileFields = [
  ['age', '角色年龄'], ['lifespan', '预计寿命'], ['heightCm', '身高'], ['health', '健康度'], ['status', '角色状态'],
] as const satisfies readonly (readonly [keyof PlayerInitialProfile, string])[];

export function createMainlineMemory(settings: MemorySettings, profile: PlayerInitialProfile = {}): MainlineMemoryState {
  const player = { ...profile, id: playerId, kind: 'player' as const, name: settings.userName };
  const error = validatePerson(player, settings);
  if (error) throw new Error(error);
  return { version: 1, turn: 0, people: [player], relationships: [] };
}

export function isMemoryTool(name: string): name is MemoryTool {
  return memoryToolNames.some((tool) => tool === name);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

function validText(value: unknown, maxLength = maxPersonDescriptionLength): value is string {
  return typeof value === 'string' && value.length <= maxLength && Boolean(value.trim());
}

function personKind(value: unknown): value is PersonKind {
  return personKinds.some((kind) => kind === value);
}

function relationshipKind(value: unknown): value is RelationshipKind {
  return relationshipKinds.some((kind) => kind === value);
}

function validateField(value: unknown, rule: FieldRule) {
  if (value === null) return true;
  if (rule === 'text') return validText(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (rule === 'height' || rule === 'length') return value > 0;
  return Number.isSafeInteger(value) && value >= 0 && (rule !== 'health' || value <= 100);
}

function validatePerson(value: unknown, settings: MemorySettings): string | undefined {
  if (!isRecord(value) || !validId(value.id) || !personKind(value.kind) || !validText(value.name, maxNameLength)) {
    return '人物须有有效的 ID、类别和姓名。';
  }
  if ((value.id === playerId) !== (value.kind === 'player') || (value.kind === 'player' && value.name !== settings.userName)) {
    return '主角的 ID 为 player，类别和姓名由存档设定。';
  }
  const adultRules: Record<string, FieldRule> = adultFields[value.kind];
  const rules: Record<string, FieldRule> = { ...personFields[value.kind], ...adultRules };
  for (const [field, entry] of Object.entries(value)) {
    if (field === 'id' || field === 'kind' || field === 'name') continue;
    if (!Object.hasOwn(rules, field)) return `当前人物类别不支持字段 ${field.slice(0, 48)}。`;
    if (Object.hasOwn(adultRules, field) && (!settings.nsfw ||
        (entry !== null && (typeof value.age !== 'number' || value.age < adultCharacterAge)))) {
      return `私密字段需要启用 NSFW，填写具体值时人物年龄须至少为 ${adultCharacterAge} 岁。`;
    }
    if (!validateField(entry, rules[field])) return `人物字段 ${field} 的值无效。${field === 'health' ? '健康度须为 0–100 的整数或 null。' : ''}`;
  }
}

function symmetric(kind: RelationshipKind) {
  return kind === 'spouse' || kind === 'bond';
}

function validateRelationship(value: unknown, people: ReadonlyMap<string, Person>): string | undefined {
  if (!isRecord(value) || !validId(value.id) || !relationshipKind(value.kind) ||
      !validId(value.fromId) || !validId(value.toId) || value.fromId === value.toId ||
      !people.has(value.fromId) || !people.has(value.toId)) return '关系须有有效的 ID、类别和两位不同的已建档人物。';
  if (Object.keys(value).some((key) => !['id', 'kind', 'fromId', 'toId', 'label', 'notes'].includes(key))) {
    return '关系包含未知字段。';
  }
  if ((value.kind === 'role' || value.kind === 'bond') ? !validText(value.label, maxNameLength)
    : value.label != null && !validText(value.label, maxNameLength)) return '关系名称无效，role 和 bond 须填写 label。';
  if ((value.kind === 'attitude' || value.notes != null) && !validText(value.notes)) return '关系说明无效，attitude 须填写 notes。';
}

function relationshipKey({ kind, fromId, toId, label }: Relationship) {
  const endpoints = symmetric(kind) ? [fromId, toId].sort() : [fromId, toId];
  return JSON.stringify([kind, ...endpoints, kind === 'role' || kind === 'bond' ? label?.trim().toLowerCase() : null]);
}

export function parseMainlineMemoryState(value: unknown, settings: MemorySettings): MainlineMemoryState | undefined {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.people) || !Array.isArray(value.relationships) ||
      value.people.length > maxPeople || value.relationships.length > maxRelationships) return;
  const turn = value.turn === undefined ? 0 : value.turn;
  if (typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 0) return;
  const people = new Map<string, Person>();
  for (const entry of value.people) {
    if (!isRecord(entry)) return;
    // Old saves include activity metadata that is no longer used.
    const { weight: _weight, lastActiveTurn: _lastActiveTurn, ...profile } = entry;
    const person = profile as Person;
    if (validatePerson(person, settings) || people.has(person.id)) return;
    people.set(person.id, person);
  }
  if (!people.has(playerId)) return;
  const relationships = new Map<string, Relationship>();
  const keys = new Set<string>();
  for (const entry of value.relationships) {
    if (validateRelationship(entry, people) || relationships.has(entry.id)) return;
    const key = relationshipKey(entry);
    if (keys.has(key)) return;
    relationships.set(entry.id, entry);
    keys.add(key);
  }
  return { version: 1, turn, people: [...people.values()], relationships: [...relationships.values()] };
}

function involves(relationship: Relationship, id: string) {
  return relationship.fromId === id || relationship.toId === id;
}

function snippet(fields: readonly unknown[], query: string) {
  if (!query) return fields.find((field): field is string => typeof field === 'string' && Boolean(field))?.slice(0, 100);
  for (const field of fields) {
    if (typeof field !== 'string' && typeof field !== 'number') continue;
    const text = String(field);
    const index = text.toLowerCase().indexOf(query);
    if (index === -1) continue;
    const start = Math.max(0, index - 24);
    const end = Math.min(text.length, index + query.length + 42);
    return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }
}

function failure(error: string) {
  return { ok: false as const, error };
}

export class MainlineMemory {
  private turn: number;
  private people: Map<string, Person>;
  private relationships: Map<string, Relationship>;

  constructor(private readonly settings: MemorySettings, state = createMainlineMemory(settings)) {
    this.turn = state.turn ?? 0;
    this.people = new Map(state.people.map((person) => [person.id, person]));
    this.relationships = new Map(state.relationships.map((relationship) => [relationship.id, relationship]));
  }

  snapshot(): MainlineMemoryState {
    return { version: 1, turn: this.turn, people: [...this.people.values()], relationships: [...this.relationships.values()] };
  }

  get missingPlayerProfileFields() {
    const player = this.people.get(playerId);
    return initialProfileFields.filter(([key]) => player?.kind !== 'player' || player[key] == null);
  }

  advanceTurn() {
    this.turn++;
  }

  findScenePeople(references: unknown) {
    if (!Array.isArray(references) || references.length > maxPeople ||
        !references.every((reference): reference is string => validText(reference)) || JSON.stringify(references).length > maxMessageLength) {
      return failure('people 须为姓名、称谓或 ID 的数组，且须在长度限制内。');
    }
    const ids = new Set<string>();
    const missing: string[] = [];
    const ambiguous: { reference: string; ids: string[]; total: number }[] = [];
    const people = [...this.people.values()];
    for (const reference of new Set(references.map((entry) => entry.trim()))) {
      const query = reference.toLowerCase();
      if (this.people.has(query)) {
        ids.add(query);
        continue;
      }
      const matches = people.filter((person) => person.name.trim().toLowerCase() === query ||
        (person.kind !== 'player' && person.socialIdentity?.trim().toLowerCase() === query));
      if (matches.length === 1) ids.add(matches[0].id);
      else if (matches.length === 0) missing.push(reference);
      else ambiguous.push({ reference, ids: matches.slice(0, searchPageSize).map(({ id }) => id), total: matches.length });
    }
    return { ok: true as const, ids: [...ids], missing, ambiguous };
  }

  execute(name: MemoryTool, args: unknown, readOnly: boolean) {
    if (!isRecord(args)) return failure('记忆工具参数须为 JSON 对象。');
    switch (name) {
      case 'memory_search': return this.search(args);
      case 'memory_read': return this.read(args);
      case 'memory_update': return readOnly ? failure('软重试期间人物记忆只读。') : this.update(args.changes);
    }
  }

  search({ query = '', personId, target, offset = 0 }: Record<string, unknown>, custom?: ReadonlyMap<string, string>) {
    if (typeof query !== 'string' || query.length > maxNameLength ||
        (target !== undefined && target !== 'person' && target !== 'relationship' && !(custom && target === 'custom')) ||
        (personId !== undefined && (!validId(personId) || !this.people.has(personId))) ||
        typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return failure('记忆搜索参数无效。');
    const keyword = query.trim().toLowerCase();
    const hits: [target: string, id: string, snippet: string, fromId: string | null, toId: string | null][] = [];
    if (target === undefined || target === 'person') {
      for (const person of this.people.values()) {
        if (personId && person.id !== personId) continue;
        const match = snippet([person.name, ...Object.values(person)], keyword);
        if (match !== undefined) hits.push(['person', person.id, match, null, null]);
      }
    }
    if (target === undefined || target === 'relationship') {
      for (const item of this.relationships.values()) {
        if (personId && !involves(item, personId)) continue;
        const match = snippet([item.notes, item.label, item.kind, this.people.get(item.fromId)?.name,
          this.people.get(item.toId)?.name, item.fromId, item.toId, item.id], keyword);
        if (match !== undefined) hits.push(['relationship', item.id, match, item.fromId, item.toId]);
      }
    }
    if (custom && !personId && (target === undefined || target === 'custom')) {
      for (const [id, value] of custom) {
        const match = snippet([id, value], keyword);
        if (match !== undefined) hits.push(['custom', id, match, null, null]);
      }
    }
    const next = offset + searchPageSize;
    return { ok: true as const, columns: ['target', 'id', 'snippet', 'fromId', 'toId'], rows: hits.slice(offset, next),
      nextOffset: next < hits.length ? next : null };
  }

  read({ target, id }: Record<string, unknown>, field?: string) {
    if (!validId(id) || (target !== 'person' && target !== 'relationship')) return failure('请提供记录类别和有效的 ID。');
    if (target === 'relationship') {
      const relationship = this.relationships.get(id);
      if (!relationship) return failure('找不到该关系。');
      if (field && !Object.hasOwn(relationship, field)) return failure('关系字段不存在或尚未填写。');
      return { ok: true as const, value: field ? Reflect.get(relationship, field) : relationship };
    }
    const person = this.people.get(id);
    if (!person) return failure('找不到该人物。');
    if (field && field !== 'spouseIds' && !Object.hasOwn(person, field)) return failure('人物字段不存在或尚未填写。');
    const spouseIds = [...this.relationships.values()].filter((item) => item.kind === 'spouse' && involves(item, id))
      .map(({ fromId, toId }) => fromId === id ? toId : fromId);
    const record = { ...person, spouseIds };
    return { ok: true as const, value: field ? Reflect.get(record, field) : record };
  }

  update(changes: unknown) {
    if (!Array.isArray(changes) || !changes.length || changes.length > maxChanges ||
        JSON.stringify(changes).length > maxMessageLength) return failure('请提供 1–12 项记忆修改，且参数须在长度限制内。');
    const people = new Map(this.people);
    const relationships = new Map(this.relationships);
    const changed = new Set<string>();
    const results = [];
    for (const change of changes) {
      if (!isRecord(change) || (change.target !== 'person' && change.target !== 'relationship') || !validId(change.id) ||
          Object.keys(change).some((key) => !['target', 'id', 'fields', 'remove'].includes(key))) {
        return failure('每项修改须有有效的 target 和 id。');
      }
      const { target, id, fields, remove } = change;
      const key = `${target}:${id}`;
      if (changed.has(key)) return failure(`同一批修改中 ${key} 只能出现一次。`);
      changed.add(key);
      if (remove === true) {
        const removed = relationships.get(id);
        if (target !== 'relationship' || fields !== undefined || !removed) return failure('只能删除一条已存在的关系。');
        relationships.delete(id);
        results.push({ target, id, removed: true });
        continue;
      }
      if ((remove !== undefined && remove !== false) || !isRecord(fields) || !Object.keys(fields).length || Object.hasOwn(fields, 'id')) {
        return failure('修改须在 fields 中填写至少一个字段，ID 由外层 id 指定。');
      }
      if (target === 'person') {
        const previous = people.get(id);
        if (previous && Object.hasOwn(fields, 'kind') && fields.kind !== previous.kind) {
          return failure(`${id} 的人物类别不能修改。`);
        }
        const person = { ...previous, ...fields, id };
        const error = validatePerson(person, this.settings);
        if (error) return failure(`${id}：${error}`);
        people.set(id, person as Person);
        results.push({ target, id, fields });
      } else {
        const item = { ...relationships.get(id), ...fields, id } as Relationship;
        if (symmetric(item.kind) && validId(item.fromId) && validId(item.toId) && item.fromId > item.toId) {
          [item.fromId, item.toId] = [item.toId, item.fromId];
        }
        relationships.set(id, item);
        results.push({ target, id, fields: item });
      }
    }
    if (people.size > maxPeople || relationships.size > maxRelationships) return failure('存档的人物或关系数量已达上限。');
    const keys = new Set<string>();
    for (const item of relationships.values()) {
      const error = validateRelationship(item, people);
      if (error) return failure(`${item.id}：${error}`);
      const key = relationshipKey(item);
      if (keys.has(key)) return failure(`关系 ${item.id} 与已有关系重复，请更新原关系。`);
      keys.add(key);
    }
    this.people = people;
    this.relationships = relationships;
    return { ok: true as const, changes: results };
  }
}
