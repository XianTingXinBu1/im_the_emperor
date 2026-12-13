'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './chat.module.css';

export default function ChatPage() {
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<string[]>([]);
  const [largeText, setLargeText] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const screen = useRef<HTMLElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const pauseMenu = useRef<HTMLDialogElement>(null);
  const menuAction = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pauseMenu.current?.open) menuAction.current?.focus();
  }, [showSettings]);

  useEffect(() => {
    try {
      setLargeText(localStorage.getItem('im-the-emperor.chat-text-size') === 'large');
    } catch {
      // The default remains available when storage is blocked.
    }
  }, []);

  useEffect(() => {
    const element = screen.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;

    const fitViewport = () => {
      if (viewport.scale !== 1) {
        element.style.removeProperty('--chat-top');
        element.style.removeProperty('--chat-height');
        return;
      }

      element.style.setProperty('--chat-top', `${viewport.offsetTop}px`);
      element.style.setProperty('--chat-height', `${viewport.height}px`);
    };

    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
    };
  }, []);

  useEffect(() => {
    const log = transcript.current;
    if (!log) return;

    const observer = new ResizeObserver(() => {
      if (followLatest.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const log = transcript.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages]);

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;

    followLatest.current = true;
    setMessages((previous) => [...previous, text]);
    setDraft('');
    input.current?.focus({ preventScroll: true });
  }

  function changeTextSize(large: boolean) {
    setLargeText(large);
    try {
      localStorage.setItem('im-the-emperor.chat-text-size', large ? 'large' : 'standard');
    } catch {
      // The change still applies to the open page.
    }
  }

  return (
    <main ref={screen} className={styles.screen} data-large-text={largeText}>
      <header className={styles.header}>
        <button
          type="button"
          className={styles.iconButton}
          aria-haspopup="dialog"
          aria-label="暂停菜单"
          title="暂停菜单"
          onClick={() => {
            pauseMenu.current?.showModal();
            menuAction.current?.focus();
          }}
        >
          <span className={styles.gear} aria-hidden="true">⚙︎</span>
        </button>
      </header>
      <div
        className={styles.transcript}
        ref={transcript}
        role="log"
        aria-label="聊天记录"
        tabIndex={0}
        onScroll={(event) => {
          const log = event.currentTarget;
          followLatest.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
        }}
      >
        <ol className={styles.messages}>
          {messages.map((message, index) => <li key={index}>{message}</li>)}
        </ol>
      </div>
      <form className={styles.composer} onSubmit={sendMessage}>
        <div className={styles.inputBox}>
          <textarea
            ref={input}
            aria-label="消息"
            placeholder="输入消息…"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className={`${styles.iconButton} ${styles.send}`}
            aria-label="发送"
            title="发送"
            disabled={!draft.trim()}
            onPointerDown={(event) => {
              if (event.button === 0 && document.activeElement === input.current) event.preventDefault();
            }}
          >
            <span className={`${styles.arrow} ${styles.sendArrow}`} aria-hidden="true" />
          </button>
        </div>
      </form>
      <dialog
        ref={pauseMenu}
        className={styles.menu}
        aria-labelledby="chat-menu-title"
        onClose={() => setShowSettings(false)}
      >
        <h2 id="chat-menu-title">{showSettings ? '设置' : '暂停'}</h2>
        {showSettings ? (
          <>
            <fieldset>
              <legend>消息字号</legend>
              <div className={styles.textOptions}>
                <label><input type="radio" name="chat-text-size" checked={!largeText} onChange={() => changeTextSize(false)} /> 标准</label>
                <label><input type="radio" name="chat-text-size" checked={largeText} onChange={() => changeTextSize(true)} /> 大字</label>
              </div>
            </fieldset>
            <div className={styles.menuActions}>
              <button ref={menuAction} type="button" onClick={() => setShowSettings(false)}>返回</button>
            </div>
          </>
        ) : (
          <div className={styles.menuActions}>
            <Link href="/">退出</Link>
            <button type="button" onClick={() => setShowSettings(true)}>设置</button>
            <button ref={menuAction} type="button" onClick={() => pauseMenu.current?.close()}>取消</button>
          </div>
        )}
      </dialog>
    </main>
  );
}
