import { maxMessageLength } from './llm';
import { isRecord, type MainlineCall } from './mainline-protocol';
import {
  MainlineMemory, isMemoryTool, memoryReadProperties, memorySearchProperties, memoryUpdateProperties, type MainlineMemoryState,
} from './mainline-memory';
import type { MainlineSettings } from './mainline-settings';

const maxKeyLength = 80;
const maxEntries = 24;
const key = { type: 'string', description: `草稿 ID 或变量名称，最多 ${maxKeyLength} 个字符。` };
const kind = { type: 'string', enum: ['draft', 'variable'] };

function defineTool(name: string, description: string, properties: Record<string, object>, required = Object.keys(properties)) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    },
  };
}

const baseTools = [
  defineTool('read', '读取一份草稿或一个变量。', { kind, key }),
  defineTool('write', '创建或覆写一份草稿或一个变量。写入只更新内部状态。', {
    kind,
    key,
    value: { type: 'string', description: '草稿使用正文文本。变量使用序列化后的 JSON 字符串，覆写时须保持原有的顶层 JSON 类型。' },
  }),
  defineTool('delete', '删除一份草稿或一个变量。', { kind, key }),
  defineTool('show_text', '读取指定草稿当前的文本，追加到玩家可见正文并返回正文编号。可以多次调用。', { key }),
  defineTool('memory_search', '搜索人物档案和人际关系，返回记录类别、ID 和匹配片段。可按人物 ID 列出涉及其本人的关系。', memorySearchProperties, []),
  defineTool('memory_read', '用类别和 ID 读取一份最新人物档案或关系记录。人物档案包含由关系表得出的配偶 ID。', memoryReadProperties),
];

function withMemoryUpdate(nsfw: boolean) {
  return [...baseTools, defineTool('memory_update', '按记录 ID 和字段名创建或编辑人物和关系，也可删除关系。整批校验后写入。',
    memoryUpdateProperties(nsfw))];
}

export const mainlineTools = withMemoryUpdate(false);
export const adultMainlineTools = withMemoryUpdate(true);

export type MainlineStoreState = {
  drafts: [string, string][];
  variables: [string, string][];
  memory?: MainlineMemoryState;
};

export type MainlineToolActivity = {
  name: string;
  kind?: 'draft' | 'variable';
  key?: string;
  error?: string;
};

function parseVariableType(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null) return 'null';
    if (Array.isArray(parsed)) return 'array';
    return typeof parsed;
  } catch {
    return undefined;
  }
}

export class MainlineStore {
  private readonly drafts: Map<string, string>;
  private readonly variables: Map<string, string>;
  readonly memory: MainlineMemory;

  constructor(private readonly settings: MainlineSettings, state?: MainlineStoreState) {
    this.drafts = new Map(state?.drafts);
    this.variables = new Map(state?.variables);
    this.memory = new MainlineMemory(settings, state?.memory);
  }

  snapshot(): MainlineStoreState {
    return {
      drafts: [...this.drafts], variables: [...this.variables], memory: this.memory.snapshot(),
    };
  }

  get keys() {
    return { drafts: [...this.drafts.keys()], variables: [...this.variables.keys()] };
  }

  execute(
    call: MainlineCall, showText: (content: string) => number, report?: (activity: MainlineToolActivity) => void,
    memoryReadOnly = false,
  ) {
    const { name } = call.function;
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments);
    } catch {
      const error = '工具参数须为有效 JSON。';
      report?.({ name, error });
      return { ok: false, error };
    }
    if (isMemoryTool(name)) {
      const result = this.memory.execute(name, args, memoryReadOnly);
      const id = isRecord(args) ? args.id ?? args.personId : undefined;
      report?.({
        name, key: typeof id === 'string' ? id.slice(0, maxKeyLength) : undefined,
        error: result.ok ? undefined : result.error,
      });
      return result;
    }
    if (!isRecord(args) || typeof args.key !== 'string' || !args.key.trim() || args.key.length > maxKeyLength) {
      const error = '请提供有效的草稿 ID 或变量名称。';
      report?.({ name, error });
      return { ok: false, error };
    }

    const kind = name === 'show_text' ? 'draft' : args.kind;
    const result = this.applyTool(name, args.key, kind, args.value, showText);
    report?.({ name, key: args.key, kind: kind === 'draft' || kind === 'variable' ? kind : undefined, error: result.error });
    return result;
  }

  private applyTool(name: string, id: string, kind: unknown, value: unknown, showText: (content: string) => number) {
    if (name === 'show_text') {
      const content = this.drafts.get(id);
      if (!content?.trim()) return { ok: false, error: '草稿不存在或没有可显示的正文。' };
      const { minLength } = this.settings;
      if (minLength !== null) {
        const actualLength = content.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
        if (actualLength < minLength) {
          return {
            ok: false,
            code: 'text_too_short',
            draftId: id,
            actualLength,
            minLength,
            error: `正文当前 ${actualLength} 字，至少需要 ${minLength} 字。请补写草稿后重新调用 show_text。`,
          };
        }
      }
      return { ok: true, draftId: id, textNumber: showText(content) };
    }

    if (kind !== 'draft' && kind !== 'variable') {
      return { ok: false, error: 'kind 须为 draft 或 variable。' };
    }
    const entries = kind === 'draft' ? this.drafts : this.variables;
    switch (name) {
      case 'read': {
        const stored = entries.get(id);
        if (stored === undefined) return { ok: false, error: '指定的记录不存在。' };
        return { ok: true, value: kind === 'draft' ? stored : JSON.parse(stored) };
      }
      case 'write': {
        if (typeof value !== 'string' || value.length > maxMessageLength) {
          return { ok: false, error: `value 须为不超过 ${maxMessageLength} 个字符的字符串。` };
        }
        const stored = entries.get(id);
        if (stored === undefined && entries.size >= maxEntries) {
          return { ok: false, error: '记录数量已达上限，请先删除一项。' };
        }
        if (kind === 'variable') {
          const receivedType = parseVariableType(value);
          if (receivedType === undefined) {
            return { ok: false, error: '写入变量时，value 须为序列化后的 JSON。' };
          }
          const expectedType = stored === undefined ? undefined : parseVariableType(stored);
          if (expectedType !== undefined && receivedType !== expectedType) {
            return {
              ok: false,
              code: 'variable_type_mismatch',
              expectedType,
              receivedType,
              error: `变量要求 ${expectedType}，本次收到 ${receivedType}，原值已保留。`,
            };
          }
        }
        entries.set(id, value);
        return { ok: true };
      }
      case 'delete':
        return entries.delete(id) ? { ok: true } : { ok: false, error: '指定的记录不存在。' };
      default:
        return { ok: false, error: '没有这个工具。' };
    }
  }
}
