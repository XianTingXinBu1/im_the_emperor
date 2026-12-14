import { parseMainlineSummary, type MainlineTranscriptEntry } from './mainline-context';
import { isRecord } from './mainline-protocol';
import { loadVariables } from './mainline-variables';
import { adultCharacterAge, createMainlineMemory, type PlayerInitialProfile } from './mainline-memory';
import type { MainlineSessionState } from './mainline-session';
import { validDraftKey } from './mainline-tools';
import { maxNameLength, parseMainlineSettings, type MainlineSettings } from './mainline-settings';

export type MainlineSave = {
  id: string;
  name?: string;
  revision: number;
  updatedAt: number;
  settings: MainlineSettings;
  session: MainlineSessionState;
  transcript: MainlineTranscriptEntry[];
};

const prefix = 'im-the-emperor.save.';
const idPattern = /^[0-9a-f]{32}$/;

export function chatHref(id: string, path = '/chat') {
  return `${path}?save=${encodeURIComponent(id)}`;
}

function normalizeTurnState(state: MainlineSessionState, transcriptLength: number, settings: MainlineSettings) {
  if (!Array.isArray(state?.history) || !Array.isArray(state.store?.drafts)) return false;
  const variables = loadVariables(settings, state.store.variables, 'memory' in state.store ? state.store.memory : undefined);
  if (!variables) return false;
  const { drafts, confirmedDrafts } = state.store;
  state.store = { drafts, variables };
  if (state.turn && Array.isArray(confirmedDrafts)) {
    state.store.confirmedDrafts = confirmedDrafts.filter(validDraftKey);
  }
  return (
    (state.summary === undefined || Boolean(parseMainlineSummary(state.summary))) &&
    (state.summaryEnd === undefined || (Number.isSafeInteger(state.summaryEnd) &&
      state.summaryEnd >= 0 && state.summaryEnd <= transcriptLength)));
}

function parseSaveName(value: unknown) {
  if (typeof value !== 'string') return;
  const name = value.trim();
  if (name && name.length <= maxNameLength) return name;
}

function readSave(id: string): MainlineSave | undefined {
  if (!idPattern.test(id)) return;
  const stored = localStorage.getItem(prefix + id);
  if (!stored) return;

  try {
    const save = JSON.parse(stored) as MainlineSave;
    const settings = parseMainlineSettings(save.settings);
    if (!settings || save.id !== id || !Number.isSafeInteger(save.revision) || !Number.isFinite(save.updatedAt) ||
        !Array.isArray(save.transcript) || !normalizeTurnState(save.session, save.transcript.length, settings)) return;

    const beforeTurn = save.session.beforeTurn;
    if (beforeTurn !== undefined) {
      const lastInput = save.transcript.findLastIndex((entry) => entry?.kind === 'player');
      const reference = beforeTurn?.start?.reference;
      if (lastInput < 0 || beforeTurn?.transcriptIndex !== lastInput ||
          typeof beforeTurn.start?.input !== 'string' || beforeTurn.start.input !== save.transcript[lastInput].content ||
          !normalizeTurnState(beforeTurn.state, lastInput, settings) ||
          (reference !== undefined && (!reference || !Number.isSafeInteger(reference.textNumber) ||
            reference.textNumber < 1 || typeof reference.content !== 'string'))) {
        delete save.session.beforeTurn;
      }
    }
    return { ...save, name: parseSaveName(save.name), settings };
  } catch {
    return;
  }
}

export function loadMainlineSave(id: string) {
  const save = readSave(id);
  if (!save) throw new Error('找不到此存档，或存档无法读取。');
  return save;
}

export function listMainlineSaves() {
  const saves: Pick<MainlineSave, 'id' | 'name' | 'updatedAt' | 'settings'>[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const save = readSave(key.slice(prefix.length));
    if (save) saves.push({ id: save.id, name: save.name, updatedAt: save.updatedAt, settings: save.settings });
  }
  return saves.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createMainlineSave(settings: MainlineSettings, profile: PlayerInitialProfile = {}) {
  const memory = createMainlineMemory(settings, profile);
  if (settings.nsfw && (profile.age == null || profile.age < adultCharacterAge)) {
    throw new Error(`启用 NSFW 前，请填写年满 ${adultCharacterAge} 岁的角色年龄。`);
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const save: MainlineSave = {
    id,
    revision: 0,
    updatedAt: Date.now(),
    settings,
    session: { store: { drafts: [], variables: { ...memory, custom: [] } }, history: [] },
    transcript: [],
  };
  localStorage.setItem(prefix + id, JSON.stringify(save));
  return save;
}

async function updateSave<T>(id: string, update: (key: string) => T): Promise<T> {
  if (!idPattern.test(id)) throw new Error('找不到此存档。');
  const key = prefix + id;
  // Serialize writes to the same save across tabs when Web Locks are available.
  if (navigator.locks) return navigator.locks.request(key, () => update(key));
  return update(key);
}

export async function renameMainlineSave(id: string, value: string) {
  const name = parseSaveName(value);
  if (!name) throw new Error(`请输入存档名称，最多 ${maxNameLength} 个字符。`);
  return updateSave(id, (key) => {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!isRecord(stored) || stored.id !== id) throw new Error('找不到此存档，或存档无法读取。');
    localStorage.setItem(key, JSON.stringify({ ...stored, name }));
  });
}

export function deleteMainlineSave(id: string) {
  return updateSave(id, (key) => localStorage.removeItem(key));
}

export function saveMainlineProgress(save: MainlineSave) {
  return updateSave(save.id, (key) => {
    const raw = localStorage.getItem(key);
    if (raw === null) throw new Error('此存档已删除，无法保存当前进度。');
    const stored: unknown = JSON.parse(raw);
    if (!isRecord(stored) || stored.revision !== save.revision) {
      throw new Error('存档已在其他页面更新，请重新加载此存档。');
    }
    const revision = save.revision + 1;
    const name = parseSaveName(stored.name);
    try {
      localStorage.setItem(key, JSON.stringify({ ...save, name, revision, updatedAt: Date.now() }));
    } catch {
      throw new Error('无法保存当前进度，请检查浏览器的可用存储空间。');
    }
    return revision;
  });
}
