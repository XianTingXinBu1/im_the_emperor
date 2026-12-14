'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { maxMessageLength } from '../../lib/llm';
import { adultCharacterAge, maxPersonDescriptionLength } from '../../lib/mainline-memory';
import {
  chatHref, createMainlineSave, deleteMainlineSave, listMainlineSaves, renameMainlineSave,
} from '../../lib/mainline-saves';
import { defaultMainlineSettings, maxNameLength, parseMainlineSettings } from '../../lib/mainline-settings';
import { Icon } from '../ui-icon';
import { BackLink } from '../back-link';
import styles from './save-screen.module.css';

export function SaveScreen({ title, children, backHref = '/', backLabel = '返回主页' }: {
  title: string; children: ReactNode; backHref?: string; backLabel?: string;
}) {
  return (
    <main className={styles.screen}>
      <header className="chapter">
        <BackLink href={backHref} label={backLabel} />
        <h1>{title}</h1>
      </header>
      {children}
    </main>
  );
}

function optionalNumber(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === 'string' && value !== '' ? Number(value) : null;
}

export function CreateSave() {
  const router = useRouter();
  const [age, setAge] = useState<number>();
  const [nsfw, setNsfw] = useState(defaultMainlineSettings.nsfw);
  const [subjective, setSubjective] = useState(true);
  const [lengthLimited, setLengthLimited] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const canEnableNsfw = age !== undefined && age >= adultCharacterAge;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const data = new FormData(event.currentTarget);
    const settings = parseMainlineSettings({
      countryName: data.get('countryName'),
      userName: data.get('userName'),
      perspective: data.get('perspective'),
      controlMode: data.get('controlMode'),
      interruption: data.get('interruption') ?? 'none',
      minLength: lengthLimited ? Number(data.get('minLength')) : null,
      nsfw: data.has('nsfw'),
    });
    if (!settings) {
      setError('请填写有效的国家名称、角色名称和创作设置。');
      return;
    }

    try {
      const save = createMainlineSave(settings, {
        age: optionalNumber(data, 'age'),
        lifespan: optionalNumber(data, 'lifespan'),
        heightCm: optionalNumber(data, 'heightCm'),
        health: optionalNumber(data, 'health'),
        status: String(data.get('status') ?? '').trim() || null,
      });
      setCreating(true);
      router.replace(chatHref(save.id));
    } catch (reason) {
      setError(reason instanceof Error && reason.name === 'Error'
        ? reason.message
        : '无法创建存档，请检查此浏览器的存储权限和空间。');
    }
  }

  return (
    <SaveScreen title="新建存档">
      <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.group}>
          <legend>基本资料</legend>
          <label className={styles.field}>
            <span>国家名称</span>
            <input name="countryName" placeholder="例如：大唐" maxLength={maxNameLength} required />
          </label>
          <label className={styles.field}>
            <span>角色名称</span>
            <input name="userName" placeholder="输入姓名" maxLength={maxNameLength} required />
          </label>
        </fieldset>
        <fieldset className={styles.group} aria-describedby="initial-profile-hint">
          <legend>初始状态</legend>
          <p id="initial-profile-hint" className={styles.hint}>以下各项均可留空，由模型根据设定和剧情补齐。</p>
          <label className={styles.field}>
            <span>角色年龄（岁）</span>
            <input
              name="age"
              type="number"
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              step={1}
              onChange={(event) => {
                const value = event.currentTarget.valueAsNumber;
                const validAge = Number.isSafeInteger(value) && value >= 0 ? value : undefined;
                setAge(validAge);
                if (validAge === undefined || validAge < adultCharacterAge) setNsfw(false);
              }}
            />
          </label>
          <label className={styles.field}>
            <span>预计寿命（岁）</span>
            <input name="lifespan" type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} />
          </label>
          <label className={styles.field}>
            <span>身高（厘米）</span>
            <input
              name="heightCm"
              type="number"
              min={0}
              step="any"
              onChange={(event) => {
                const input = event.currentTarget;
                input.setCustomValidity(input.valueAsNumber === 0 ? '身高须大于 0 厘米。' : '');
              }}
            />
          </label>
          <label className={styles.field}>
            <span>健康度（0–100）</span>
            <input name="health" type="number" min={0} max={100} step={1} />
          </label>
          <label className={`${styles.field} ${styles.fullWidth}`}>
            <span>开局状态</span>
            <textarea name="status" rows={3} maxLength={maxPersonDescriptionLength} placeholder="例如：初登皇位，旅途劳顿" />
          </label>
        </fieldset>
        <fieldset className={styles.group}>
          <legend>创作设置</legend>
          <label className={styles.field}>
            <span>叙述人称</span>
            <select name="perspective" defaultValue={defaultMainlineSettings.perspective}>
              <option value="first">第一人称（我）</option>
              <option value="second">第二人称（你）</option>
              <option value="third">第三人称（角色名）</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>操控模式</span>
            <select
              name="controlMode"
              defaultValue={defaultMainlineSettings.controlMode}
              onChange={(event) => setSubjective(event.target.value === 'subjective')}
            >
              <option value="subjective">主观操控（由玩家决定角色行为）</option>
              <option value="objective">客观操控（AI 可以补写角色行为）</option>
            </select>
          </label>
          <label className={styles.field} hidden={!subjective}>
            <span>抢话设置</span>
            <select name="interruption" defaultValue={defaultMainlineSettings.interruption} disabled={!subjective}>
              <option value="none">不抢话</option>
              <option value="retell">可转述</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>正文长度</span>
            <select value={lengthLimited ? 'minimum' : 'unlimited'} onChange={(event) => setLengthLimited(event.target.value === 'minimum')}>
              <option value="unlimited">不限制</option>
              <option value="minimum">设定每次发布的最低字数</option>
            </select>
          </label>
          {lengthLimited && (
            <label className={styles.field}>
              <span>最低字数</span>
              <input name="minLength" type="number" min={1} max={maxMessageLength} step={1} required />
            </label>
          )}
          <div className={styles.contentSetting}>
            <label className={styles.checkbox}>
              <input
                name="nsfw"
                type="checkbox"
                checked={nsfw}
                disabled={!canEnableNsfw}
                onChange={(event) => setNsfw(event.currentTarget.checked)}
                aria-describedby="nsfw-hint"
              />
              启用 NSFW 内容
            </label>
            <p id="nsfw-hint" className={styles.hint} aria-live="polite">{nsfw
              ? '本档已开启成人创作指令和成年角色私密字段，实际输出取决于模型服务。'
              : `默认关闭。角色年龄满 ${adultCharacterAge} 岁后可开启。`}</p>
          </div>
        </fieldset>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={styles.primary} type="submit" disabled={creating}><Icon name="brush" />{creating ? '正在创建…' : '创建存档'}</button>
      </form>
    </SaveScreen>
  );
}

type SaveAction = { type: 'rename' | 'delete'; id: string; name: string; label: string };

const saveDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function LoadSaves() {
  const [saves, setSaves] = useState<ReturnType<typeof listMainlineSaves>>();
  const [listError, setListError] = useState('');
  const [action, setAction] = useState<SaveAction>();
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const refresh = useCallback(() => {
    try {
      setSaves(listMainlineSaves());
      setListError('');
    } catch {
      setListError('无法读取浏览器中的存档。');
    }
  }, []);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.storageArea === window.localStorage) refresh();
    }
    refresh();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refresh]);

  useEffect(() => {
    if (action && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [action]);

  function openAction(next: SaveAction) {
    setActionError('');
    setAction(next);
  }

  function closeAction() {
    dialog.current?.close();
    setAction(undefined);
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || pending) return;
    const name = new FormData(event.currentTarget).get('name');
    setPending(true);
    setActionError('');
    try {
      if (action.type === 'rename') {
        await renameMainlineSave(action.id, typeof name === 'string' ? name : '');
      } else {
        await deleteMainlineSave(action.id);
      }
      closeAction();
      if (action.type === 'delete') {
        const index = saves?.findIndex(({ id }) => id === action.id) ?? -1;
        const row = list.current?.children[index];
        const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
        const nextFocus = neighbor?.querySelector('a') ?? title.current;
        nextFocus?.focus();
      }
      refresh();
    } catch (reason) {
      const message = action.type === 'rename' ? '无法重命名存档。' : '无法删除存档。';
      setActionError(reason instanceof Error && reason.name === 'Error' ? reason.message : message);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className={styles.archive}>
      <header className="chapter">
        <BackLink href="/" label="返回主页" />
        <h1 ref={title} tabIndex={-1}>加载存档</h1>
      </header>
      {listError ? <p className={styles.archiveState} role="alert">{listError}</p> : !saves ? (
        <p className={styles.archiveState} role="status">正在读取存档…</p>
      ) : saves.length === 0 ? (
        <div className={styles.archiveState}>
          <Icon name="scroll" />
          <p>此浏览器中还没有存档。</p>
          <Link href="/chat" className={styles.primary}>新建存档</Link>
        </div>
      ) : (
        <section aria-label="存档列表">
          <div className={styles.listInfo}>
            <span>共 {saves.length} 个存档</span>
            {saves.length > 1 && <span>最近更新优先</span>}
          </div>
          <ul ref={list} className={styles.saves}>
            {saves.map(({ id, name, settings, updatedAt }) => {
              const defaultName = `${settings.countryName} · ${settings.userName}`;
              const label = name ?? defaultName;
              return (
                <li key={id}>
                  <Link className={styles.saveLink} href={chatHref(id)} aria-label={`继续游戏 ${label}`}>
                    <div className={styles.saveDetails}>
                      <h2>{label}</h2>
                      {settings.nsfw && <span>NSFW 已开启</span>}
                      {name && <p>{defaultName}</p>}
                      <time dateTime={new Date(updatedAt).toISOString()}>{saveDate.format(updatedAt)}</time>
                    </div>
                    <span className={styles.resume}>继续游戏 <span aria-hidden="true">→</span></span>
                  </Link>
                  <div className={styles.cardActions}>
                    <button
                      type="button"
                      aria-label={`重命名存档 ${label}`}
                      aria-haspopup="dialog"
                      onClick={() => openAction({ type: 'rename', id, name: name ?? '', label })}
                    >重命名</button>
                    <button
                      type="button"
                      className={styles.danger}
                      aria-label={`删除存档 ${label}`}
                      aria-haspopup="dialog"
                      onClick={() => openAction({ type: 'delete', id, name: name ?? '', label })}
                    >删除</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="save-action-title"
        aria-describedby={action?.type === 'delete' ? 'save-delete-description' : undefined}
        onCancel={(event) => {
          event.preventDefault();
          if (!pending) closeAction();
        }}
      >
        {action && (
          <form onSubmit={submitAction}>
            <h2 id="save-action-title">{action.type === 'rename' ? '重命名存档' : '删除存档'}</h2>
            {action.type === 'rename' ? (
              <label className={styles.field}>
                <span>存档名称</span>
                <input
                  name="name"
                  defaultValue={action.name}
                  placeholder={action.label}
                  maxLength={maxNameLength}
                  readOnly={pending}
                  required
                />
              </label>
            ) : <p id="save-delete-description">永久删除「{action.label}」？此操作无法撤销。</p>}
            {actionError && <p className={styles.error} role="alert">{actionError}</p>}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondary}
                disabled={pending}
                onClick={closeAction}
              >取消</button>
              <button
                type="submit"
                className={action.type === 'delete' ? styles.delete : styles.primary}
                disabled={pending}
              >{action.type === 'rename' ? '保存名称' : '确认删除'}</button>
            </div>
          </form>
        )}
      </dialog>
    </main>
  );
}
