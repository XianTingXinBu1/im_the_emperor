'use client';

import Link from 'next/link';
import { useRef } from 'react';
import styles from './chat.module.css';

export function ChatPauseMenu() {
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
        <span className={styles.gear} aria-hidden="true">⚙︎</span>
      </button>
      <dialog ref={dialog} className={styles.menu} aria-labelledby="chat-menu-title">
        <h2 id="chat-menu-title">暂停</h2>
        <div className={styles.menuActions}>
          <Link href="/">退出</Link>
          <Link href="/chat/settings" onNavigate={() => dialog.current?.close()}>设置</Link>
          <button ref={cancel} type="button" onClick={() => dialog.current?.close()}>取消</button>
        </div>
      </dialog>
    </>
  );
}
