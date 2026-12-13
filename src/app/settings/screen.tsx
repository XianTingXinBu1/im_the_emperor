import Link from 'next/link';
import { SettingsTabs, type SettingsCategory } from './settings-tabs';
import styles from './settings.module.css';

export function SettingsScreen({ category, fromChat = false }: {
  category?: SettingsCategory;
  fromChat?: boolean;
}) {
  return (
    <main className={styles.screen}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link className={styles.back} href={fromChat ? '/chat' : '/'}>
            {fromChat ? '返回聊天' : '返回主页'}
          </Link>
          <h1>设置</h1>
        </div>
      </header>
      <div className={styles.content}>
        <SettingsTabs initialCategory={category} />
      </div>
    </main>
  );
}
