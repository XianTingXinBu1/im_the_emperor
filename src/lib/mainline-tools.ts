import { maxMessageLength } from './llm';
import { isRecord, type MainlineCall } from './mainline-protocol';
import { isMemoryTool, participantIds, memorySearchProperties, memoryUpdateProperties } from './mainline-memory';
import { MainlineVariables, type VariableState } from './mainline-variables';
import type { MainlineSettings } from './mainline-settings';

const key = { type: 'string', description: '草稿 ID，最多 80 个字符。' };
const kind = { type: 'string', enum: ['draft', 'variable'] };
const path = { type: 'string', description: '变量路径：player、characters.<人物ID>、relationships.<关系ID> 或 custom.<变量名>。人物和关系可追加 .字段。' };
const value = { type: 'string', description: '草稿为纯文本，单字段和自定义变量为序列化的 JSON 字符串。' };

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

function variableTools(nsfw: boolean) {
  const fields = memoryUpdateProperties(nsfw).changes.items.properties.fields;
  const change = { path, fields, value, remove: { type: 'boolean', description: '删除关系或自定义变量时传 true。' } };
  return [
    defineTool('search', '分页搜索变量，返回路径和命中片段。personId 可筛选涉及某人的关系。', {
      ...memorySearchProperties, target: { type: 'string', enum: ['person', 'relationship', 'custom'] },
    }, []),
    defineTool('read', '传 path 读取变量，或传 kind=draft 和 key 读取草稿。', { path, kind, key }, []),
    defineTool('write', '人物、关系用 path 和 fields 局部更新。单字段或自定义变量用 path 和 value。批量只传 changes，整批生效。草稿用 kind=draft、key、value。', {
      path, fields, value, kind, key, changes: { type: 'array', minItems: 1, maxItems: 12, items: {
        type: 'object', properties: change, required: ['path'], additionalProperties: false,
      } },
    }, []),
    defineTool('delete', '传 path 删除关系或自定义变量，或传 kind=draft 和 key 删除草稿。', { path, kind, key }, []),
    defineTool('show_text', '发布草稿当前的文本并返回正文编号。可以多次调用。', { key, participantIds }, ['key']),
  ];
}

export const mainlineTools = variableTools(false);
export const adultMainlineTools = variableTools(true);
export type MainlineStoreState = { drafts: [string, string][]; variables: VariableState };

export type MainlineToolActivity = {
  name: string;
  kind?: 'draft' | 'variable';
  key?: string;
  error?: string;
};

type ToolResult = {
  ok: boolean; error?: string; value?: unknown; code?: string; draftId?: string; actualLength?: number;
  expectedType?: string; receivedType?: string;
};

export class MainlineStore {
  private readonly drafts: Map<string, string>;
  readonly variables: MainlineVariables;

  constructor(private readonly settings: MainlineSettings, state?: MainlineStoreState) {
    this.drafts = new Map(state?.drafts);
    this.variables = new MainlineVariables(settings, state?.variables);
  }

  snapshot(): MainlineStoreState {
    return { drafts: [...this.drafts], variables: this.variables.snapshot() };
  }

  get keys() {
    return { drafts: [...this.drafts.keys()], variables: this.variables.customPaths };
  }

  execute(
    call: MainlineCall, showText: (content: string) => number, report?: (activity: MainlineToolActivity) => void,
    memoryReadOnly = false,
  ): ToolResult & Record<string, unknown> {
    const { name } = call.function;
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments);
    } catch {
      const error = '工具参数须为有效 JSON。';
      report?.({ name, error });
      return { ok: false, error };
    }
    if (!isRecord(args)) return { ok: false, error: '工具参数须为 JSON 对象。' };
    // Older in-flight conversations can still refer to the former tool names.
    if (isMemoryTool(name)) {
      const result = this.variables.records.execute(name, args, memoryReadOnly);
      report?.({ name, error: result.ok ? undefined : result.error });
      return result;
    }
    const draft = name === 'show_text' || args.kind === 'draft';
    const path = args.path ?? (args.kind === 'variable' && typeof args.key === 'string' ? 'custom.' + args.key : undefined);
    const label = draft ? args.key : path ?? (Array.isArray(args.changes) ? args.changes.map((item) => item?.path).join('、') : args.query);
    const result = draft ? this.applyDraft(name, args, showText, memoryReadOnly) : this.applyVariable(name, args, path, memoryReadOnly);
    report?.({ name, kind: draft ? 'draft' : 'variable', key: typeof label === 'string' ? label.slice(0, 120) : undefined,
      error: 'error' in result ? result.error : undefined });
    return result;
  }

  private applyVariable(name: string, args: Record<string, unknown>, path: unknown, readOnly: boolean) {
    if (name === 'search') return this.variables.search(args);
    if (name === 'read') return this.variables.read(path, readOnly);
    if (name === 'delete') return this.variables.change([{ path, remove: true }], readOnly);
    if (name !== 'write') return { ok: false, error: '没有这个工具。' };
    if (args.changes !== undefined && (path !== undefined || args.fields !== undefined || args.value !== undefined)) {
      return { ok: false, error: '批量修改请只传 changes。' };
    }
    return this.variables.change(args.changes ?? [{ path, fields: args.fields, value: args.value }], readOnly);
  }

  private applyDraft(name: string, args: Record<string, unknown>, showText: (content: string) => number, readOnly: boolean) {
    const { key: id, value } = args;
    if (typeof id !== 'string' || !id.trim() || id.length > 80 || args.path !== undefined || args.changes !== undefined) {
      return { ok: false, error: '草稿请单独提供有效的 key。' };
    }
    if (name === 'show_text') {
      const participants = readOnly ? undefined : args.participantIds;
      if (participants !== undefined && !this.variables.records.validParticipants(participants)) {
        return { ok: false, error: 'participantIds 须为不重复的已建档人物 ID 列表。' };
      }
      const content = this.drafts.get(id);
      if (!content?.trim()) return { ok: false, error: '草稿不存在或没有可显示的正文。' };
      const { minLength } = this.settings;
      if (minLength !== null) {
        const actualLength = content.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
        if (actualLength < minLength) {
          return {
            ok: false,
            code: 'text_too_short' as const,
            draftId: id,
            actualLength,
            minLength,
            error: `正文当前 ${actualLength} 字，至少需要 ${minLength} 字。请补写草稿后重新调用 show_text。`,
          };
        }
      }
      if (Array.isArray(participants)) this.variables.records.markActive(participants);
      return { ok: true, draftId: id, textNumber: showText(content) };
    }

    if (name === 'write') {
      if (typeof value !== 'string' || value.length > maxMessageLength) return { ok: false, error: '草稿须为不超过 12000 位的文本。' };
      if (!this.drafts.has(id) && this.drafts.size >= 24) return { ok: false, error: '每档最多 24 份草稿。' };
      this.drafts.set(id, value);
      return { ok: true };
    }
    if (!this.drafts.has(id)) return { ok: false, error: '指定的草稿不存在。' };
    if (name === 'read') return { ok: true, value: this.drafts.get(id) };
    if (name === 'delete') return { ok: this.drafts.delete(id) };
    return { ok: false, error: '没有这个草稿操作。' };
  }
}
