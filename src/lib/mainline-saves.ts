import { parseMainlineSummary, type MainlineTranscriptEntry } from './mainline-context';
import { isRecord } from './mainline-protocol';
import type { MainlineSessionState } from './mainline-session';
import { parseMainlineSettings, type MainlineSettings } from './mainline-settings';

export type MainlineSave = {
  id: string;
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

function readSave(id: string): MainlineSave | undefined {
  if (!idPattern.test(id)) return;
  const stored = localStorage.getItem(prefix + id);
  if (!stored) return;

  try {
    const save = JSON.parse(stored) as MainlineSave;
    const settings = parseMainlineSettings(save.settings);
    if (!settings || save.id !== id || !Number.isSafeInteger(save.revision) || !Number.isFinite(save.updatedAt) ||
        !Array.isArray(save.transcript) || !Array.isArray(save.session.history) ||
        (save.session.summary !== undefined && !parseMainlineSummary(save.session.summary)) ||
        (save.session.summaryEnd !== undefined && (!Number.isSafeInteger(save.session.summaryEnd) ||
          save.session.summaryEnd < 0 || save.session.summaryEnd > save.transcript.length)) ||
        !Array.isArray(save.session.store.drafts) || !Array.isArray(save.session.store.variables)) return;
    return { ...save, settings };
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
  const saves: Pick<MainlineSave, 'id' | 'updatedAt' | 'settings'>[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const save = readSave(key.slice(prefix.length));
    if (save) saves.push({ id: save.id, updatedAt: save.updatedAt, settings: save.settings });
  }
  return saves.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createMainlineSave(settings: MainlineSettings) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const save: MainlineSave = {
    id,
    revision: 0,
    updatedAt: Date.now(),
    settings,
    session: { store: { drafts: [], variables: [] }, history: [] },
    transcript: [],
  };
  localStorage.setItem(prefix + id, JSON.stringify(save));
  return save;
}

export function saveMainlineProgress(save: MainlineSave) {
  const key = prefix + save.id;
  const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
  if (!isRecord(stored) || stored.revision !== save.revision) {
    throw new Error('存档已在其他页面更新，请重新加载此存档。');
  }
  const revision = save.revision + 1;
  try {
    localStorage.setItem(key, JSON.stringify({ ...save, revision, updatedAt: Date.now() }));
  } catch {
    throw new Error('无法保存当前进度，请检查浏览器的可用存储空间。');
  }
  return revision;
}
