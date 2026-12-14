import { maxMessageLength } from './llm';
import { MainlineMemory, createMainlineMemory, isMainlineMemoryState, type MainlineMemoryState } from './mainline-memory';
import { isRecord } from './mainline-protocol';
import type { MainlineSettings } from './mainline-settings';

export type VariableState = MainlineMemoryState & { custom: [string, string][] };
const maxCustom = 24;
const maxName = 80;
const fail = (error: string) => ({ ok: false as const, error });

function jsonType(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
  } catch {
    return undefined;
  }
}

function validCustomKey(id: string) {
  return id.length <= maxName && !!id.trim();
}

// Only the legacy format stores the character tables beside the variable array.
export function loadVariables(settings: MainlineSettings, variables: unknown, memory?: unknown): VariableState | undefined {
  const legacy = Array.isArray(variables);
  const records = legacy ? (memory === undefined ? createMainlineMemory(settings) : memory) : variables;
  const custom = legacy ? variables : isRecord(variables) ? variables.custom : undefined;
  if (!isMainlineMemoryState(records, settings) || !Array.isArray(custom) || custom.length > maxCustom) return;
  const ids = new Set<string>();
  for (const pair of custom) {
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const [key, value] = pair;
    if (typeof key !== 'string' || !validCustomKey(key) || ids.has(key) || typeof value !== 'string' ||
        value.length > maxMessageLength || !jsonType(value)) return;
    ids.add(key);
  }
  return { ...records, custom };
}

export function variablePath(target: string, id: string) {
  if (target === 'person') return id === 'player' ? 'player' : `characters.${id}`;
  return target === 'relationship' ? `relationships.${id}` : `custom.${id}`;
}

// Resolve a fixed set of paths. Dots within a custom name are literal, including in old saves.
function resolvePath(path: unknown) {
  if (typeof path !== 'string') return;
  if (path.startsWith('custom.')) {
    const id = path.slice(7);
    if (validCustomKey(id)) return { target: 'custom', id } as const;
    return;
  }
  const match = /^(player|characters\.([a-z0-9][a-z0-9_-]{0,47})|relationships\.([a-z0-9][a-z0-9_-]{0,47}))(?:\.([a-zA-Z][a-zA-Z0-9]*))?$/.exec(path);
  if (!match || match[2] === 'player') return;
  return { target: match[3] ? 'relationship' : 'person', id: match[3] ?? match[2] ?? 'player', field: match[4] } as const;
}

export class MainlineVariables {
  readonly records: MainlineMemory;
  private custom: Map<string, string>;

  constructor(settings: MainlineSettings, state?: VariableState) {
    this.records = new MainlineMemory(settings, state);
    this.custom = new Map(state?.custom);
  }

  snapshot(): VariableState {
    return { ...this.records.snapshot(), custom: [...this.custom] };
  }

  get customPaths() {
    return [...this.custom.keys()].map((id) => variablePath('custom', id));
  }

  search(args: Record<string, unknown>) {
    const result = this.records.search(args, this.custom);
    if (!result.ok) return result;
    return { ...result, columns: ['path', ...result.columns], rows: result.rows.map((row) => [variablePath(row[0], row[1]), ...row]) };
  }

  read(path: unknown, readOnly: boolean) {
    const ref = resolvePath(path);
    if (!ref) return fail('无效的变量路径。');
    if (ref.target === 'custom') {
      const value = this.custom.get(ref.id);
      return value === undefined ? fail('指定的变量不存在。') : { ok: true as const, value: JSON.parse(value) };
    }
    return this.records.read(ref, readOnly, ref.field);
  }

  // Stage custom values first. The record validator commits only once the whole batch passes.
  change(changes: unknown, readOnly: boolean) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 12) return fail('请提供 1–12 项变量修改。');
    const custom = new Map(this.custom);
    const records = new Map<string, { target: string; id: string; fields?: Record<string, unknown>; remove?: true }>();
    const touched = new Set<string>();
    for (const item of changes) {
      if (!isRecord(item) || typeof item.path !== 'string') return fail('每项修改须指定变量路径。');
      const { path, fields, value, remove } = item;
      const ref = resolvePath(path);
      if (!ref || (remove !== undefined && typeof remove !== 'boolean') || (remove && (fields !== undefined || value !== undefined))) {
        return fail(`变量路径或删除参数无效：${path.slice(0, 96)}`);
      }
      if (touched.has(path)) return fail('同一批中不能重复修改同一路径。');
      touched.add(path);
      const { target, id } = ref;
      if (target === 'custom') {
        if (remove) {
          if (!custom.delete(id)) return fail('指定的变量不存在。');
          continue;
        }
        const old = custom.get(id);
        if (old === undefined && /^(player|characters|relationships)(\.|$)/i.test(id.trim())) return fail('请直接使用对应的人物或关系路径。');
        if (fields !== undefined || typeof value !== 'string' || value.length > maxMessageLength) return fail('自定义变量须提供最多 12000 位的 JSON 字符串。');
        const receivedType = jsonType(value);
        if (!receivedType) return fail('变量值须为序列化后的 JSON。');
        const expectedType = old === undefined ? undefined : jsonType(old);
        if (expectedType && expectedType !== receivedType) return {
          ...fail(`变量要求 ${expectedType}，本次收到 ${receivedType}，原值已保留。`),
          code: 'variable_type_mismatch' as const, expectedType, receivedType,
        };
        custom.set(id, value);
        continue;
      }
      if (readOnly) return fail('软重试期间人物和关系变量只读。');
      const root = variablePath(target, id);
      const previous = records.get(root);
      if (remove) {
        if (target !== 'relationship' || ref.field || previous) return fail('只能删除整条关系或自定义变量。');
        records.set(root, { target, id, remove: true });
        continue;
      }
      let patch: Record<string, unknown>;
      if (ref.field) {
        if (fields !== undefined || typeof value !== 'string' || !jsonType(value)) return fail('字段值须为序列化后的 JSON。');
        patch = { [ref.field]: JSON.parse(value) };
      } else {
        if (!isRecord(fields) || !Object.keys(fields).length || value !== undefined) return fail('人物或关系须通过 fields 提交要修改的字段。');
        patch = fields;
      }
      if (previous?.remove || Object.keys(patch).some((key) => Object.hasOwn(previous?.fields ?? {}, key))) return fail('同一批不能重复修改或删除同一字段。');
      records.set(root, { target, id, fields: { ...previous?.fields, ...patch } });
    }
    if (custom.size > maxCustom) return fail('每档最多 24 个自定义变量。');
    if (records.size) {
      const result = this.records.update([...records.values()]);
      if (!result.ok) return result;
    }
    this.custom = custom;
    return { ok: true as const, paths: [...touched] };
  }
}
