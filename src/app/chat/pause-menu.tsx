'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import type { VariableState } from '../../lib/mainline-variables';
import { chatHref } from '../../lib/mainline-saves';
import { Icon } from '../ui-icon';
import { BackLink } from '../back-link';
import styles from './chat.module.css';

export function BackToChat() {
  const id = useSearchParams().get('save');
  return <BackLink href={id ? chatHref(id) : '/chat'} label="返回聊天" />;
}

export function ChatPauseMenu({ saveId, nsfw, variables }: { saveId: string; nsfw: boolean; variables: VariableState }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        type="button"
        className={styles.iconButton}
        aria-haspopup="dialog"
        aria-label="暂停菜单"
        title="暂停菜单"
        onClick={() => {
          dialog.current?.showModal();
          cancel.current?.focus();
        }}
      >
        <Icon name="settings" />
      </button>
      <dialog ref={dialog} className={styles.menu} aria-labelledby="chat-menu-title">
        <h2 id="chat-menu-title">暂停</h2>
        <p className={styles.retryHint}>本档 NSFW {nsfw ? '已开启' : '已关闭'} · 第 {variables.turn ?? 0} 轮</p>
        <details className={styles.variables}>
          <summary>游戏变量 · {variables.people.length} 人 / {variables.relationships.length} 条关系 / {variables.custom.length} 自定义</summary>
          <p className={styles.retryHint}>人物和关系详情见聊天顶部的「人物关系」。</p>
          <dl aria-live="polite">
            {variables.custom.map(([key, value]) => (
              <div key={key}><dt>custom.{key}</dt><dd>{value}</dd></div>
            ))}
          </dl>
          {!variables.custom.length && <p className={styles.retryHint}>暂无自定义变量。</p>}
        </details>
        <div className={styles.menuActions}>
          <Link href="/">退出</Link>
          <Link href={chatHref(saveId, '/chat/settings')} onNavigate={() => dialog.current?.close()}>设置</Link>
          <button ref={cancel} type="button" onClick={() => dialog.current?.close()}>取消</button>
        </div>
      </dialog>
    </>
  );
}
