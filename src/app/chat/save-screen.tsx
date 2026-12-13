'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { maxMessageLength } from '../../lib/llm';
import { chatHref, createMainlineSave, listMainlineSaves } from '../../lib/mainline-saves';
import { defaultMainlineSettings, maxNameLength, parseMainlineSettings } from '../../lib/mainline-settings';
import styles from './save-screen.module.css';

export function SaveScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.screen}>
      <header className={styles.header}>
        <Link href="/">返回主页</Link>
        <h1>{title}</h1>
      </header>
      {children}
    </main>
  );
}

export function CreateSave() {
  const router = useRouter();
  const [subjective, setSubjective] = useState(true);
  const [lengthLimited, setLengthLimited] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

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
      const save = createMainlineSave(settings);
      setCreating(true);
      router.replace(chatHref(save.id));
    } catch {
      setError('无法创建存档，请检查此浏览器的存储权限和空间。');
    }
  }

  return (
    <SaveScreen title="新建存档">
      <form className={styles.form} onSubmit={submit}>
        <label className={styles.field}>
          <span>国家名称</span>
          <input name="countryName" maxLength={maxNameLength} required />
        </label>
        <label className={styles.field}>
          <span>角色名称</span>
          <input name="userName" maxLength={maxNameLength} required />
        </label>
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
        <label className={styles.checkbox}>
          <input name="nsfw" type="checkbox" defaultChecked={defaultMainlineSettings.nsfw} />
          启用 NSFW 内容
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={styles.primary} type="submit" disabled={creating}>创建存档</button>
      </form>
    </SaveScreen>
  );
}

export function LoadSaves() {
  const [saves, setSaves] = useState<ReturnType<typeof listMainlineSaves>>();
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      setSaves(listMainlineSaves());
    } catch {
      setError('无法读取浏览器中的存档。');
    }
  }, []);

  return (
    <SaveScreen title="加载存档">
      {error ? <p role="alert">{error}</p> : !saves ? <p role="status">正在读取存档…</p> : (
        saves.length ? (
          <ul className={styles.saves}>
            {saves.map(({ id, settings, updatedAt }) => (
              <li key={id}>
                <Link href={chatHref(id)}>
                  <strong>{settings.countryName} · {settings.userName}</strong>
                  <time dateTime={new Date(updatedAt).toISOString()}>{new Date(updatedAt).toLocaleString('zh-CN')}</time>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p>此浏览器中还没有存档。</p>
      )}
      <Link className={styles.primary} href="/chat">新建存档</Link>
    </SaveScreen>
  );
}
