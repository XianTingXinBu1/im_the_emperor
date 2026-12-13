'use client';

import { usePreferences } from './preferences';
import styles from './settings.module.css';

export function AppearanceSettings() {
  const { ready, size, setSize } = usePreferences();

  return (
    <fieldset className={styles.fieldset} disabled={!ready}>
      <legend>消息字号</legend>
      <div className={styles.choices}>
        <label>
          <input type="radio" name="chat-text-size" checked={size === 'standard'} onChange={() => setSize('standard')} />
          标准
        </label>
        <label>
          <input type="radio" name="chat-text-size" checked={size === 'large'} onChange={() => setSize('large')} />
          大字
        </label>
      </div>
      <p className={styles.preview} data-size={size}>
        晨钟响过三声，殿门徐徐开启。
        <br />
        <span>「陛下，该上朝了。」</span>
      </p>
    </fieldset>
  );
}
