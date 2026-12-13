'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { emptyLlmConfig, type LlmConfig } from '../../lib/llm';
import { loadLlmPreferences, saveLlmPreferences } from '../../lib/llm-preferences';

const textSizeKey = 'im-the-emperor.chat-text-size';

type TextSize = 'standard' | 'large';

const Preferences = createContext<{
  ready: boolean;
  size: TextSize;
  setSize: (size: TextSize) => void;
  llm: LlmConfig;
  saveLlm: (config: LlmConfig) => boolean;
} | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState<TextSize>('standard');
  const [llm, setLlm] = useState(emptyLlmConfig);

  useEffect(() => {
    try {
      setSize(localStorage.getItem(textSizeKey) === 'large' ? 'large' : 'standard');
    } catch {
      // Keep the default size when storage is unavailable.
    }
    setLlm(loadLlmPreferences());
    setReady(true);
  }, []);

  function changeSize(value: TextSize) {
    setSize(value);
    try {
      localStorage.setItem(textSizeKey, value);
    } catch {
      // The setting still applies during client-side navigation.
    }
  }

  function saveLlm(config: LlmConfig) {
    setLlm(config);
    return saveLlmPreferences(config);
  }

  return (
    <Preferences.Provider value={{ ready, size, setSize: changeSize, llm, saveLlm }}>
      {children}
    </Preferences.Provider>
  );
}

export function usePreferences() {
  const context = useContext(Preferences);
  if (!context) throw new Error('PreferencesProvider is missing.');
  return context;
}
