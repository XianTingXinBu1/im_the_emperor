'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { AppearanceSettings } from './appearance-settings';
import { LlmSettings } from './llm-settings';
import { useTabOrientation } from './use-tab-orientation';
import styles from './settings.module.css';

const settingsLabels = { llm: 'LLM 服务配置', appearance: '外观' };
export type SettingsCategory = keyof typeof settingsLabels;
const categories = Object.keys(settingsLabels) as SettingsCategory[];

export function SettingsTabs({ initialCategory = 'llm' }: { initialCategory?: SettingsCategory }) {
  const [active, setActive] = useState(initialCategory);
  const orientation = useTabOrientation();
  const id = useId();
  const buttons = useRef<Partial<Record<SettingsCategory, HTMLButtonElement | null>>>({});

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = categories.length - 1;
    let next: number;
    switch (event.key) {
      case orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft':
        next = index === 0 ? last : index - 1;
        break;
      case orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight':
        next = index === last ? 0 : index + 1;
        break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    const category = categories[next];
    setActive(category);
    buttons.current[category]?.focus();
  }

  return (
    <div className={styles.tabs}>
      <div className={styles.tabList} role="tablist" aria-label="设置类别" aria-orientation={orientation}>
        {categories.map((category, index) => (
          <button
            key={category}
            ref={(node) => { buttons.current[category] = node; }}
            className={styles.tab}
            id={`${id}-tab-${category}`}
            type="button"
            role="tab"
            aria-selected={active === category}
            aria-controls={`${id}-panel-${category}`}
            tabIndex={active === category ? 0 : -1}
            onClick={() => setActive(category)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {settingsLabels[category]}
          </button>
        ))}
      </div>
      {categories.map((category) => (
        <div
          key={category}
          className={styles.tabPanel}
          id={`${id}-panel-${category}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${category}`}
          hidden={active !== category}
          tabIndex={0}
        >
          {category === 'llm' ? <LlmSettings /> : <AppearanceSettings />}
        </div>
      ))}
    </div>
  );
}
