import Link from 'next/link';
import { BackToChat } from '../chat/pause-menu';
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
          {fromChat
            ? <BackToChat className={styles.back} />
            : <Link className={styles.back} href="/">返回主页</Link>}
          <h1>设置</h1>
        </div>
      </header>
      <div className={styles.content}>
        <SettingsTabs initialCategory={category} />
      </div>
    </main>
  );
}
