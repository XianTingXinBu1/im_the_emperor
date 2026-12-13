'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { emptyLlmConfig, parseContextWindow, type LlmConfig } from '../../lib/llm';

const textSizeKey = 'im-the-emperor.chat-text-size';
const llmConfigKey = 'im-the-emperor.llm-config';
const llmKeyKey = 'im-the-emperor.llm-api-key';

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
    const config = { ...emptyLlmConfig };
    try {
      setSize(localStorage.getItem(textSizeKey) === 'large' ? 'large' : 'standard');
      const saved = JSON.parse(localStorage.getItem(llmConfigKey) ?? 'null');
      if (typeof saved?.baseUrl === 'string' && typeof saved?.model === 'string') {
        config.baseUrl = saved.baseUrl;
        config.model = saved.model;
        config.contextWindow = parseContextWindow(saved.contextWindow) ?? config.contextWindow;
      }
    } catch {
      // Use the defaults if storage is unavailable or the stored config is invalid.
    }

    try {
      const saved = JSON.parse(sessionStorage.getItem(llmKeyKey) ?? 'null');
      if (saved?.baseUrl === config.baseUrl && typeof saved.apiKey === 'string') {
        config.apiKey = saved.apiKey;
      }
    } catch {
      // The player can enter a key for the current page session.
    }

    setLlm(config);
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
    const { baseUrl, model, apiKey, contextWindow } = config;
    let persisted = true;
    try {
      localStorage.setItem(llmConfigKey, JSON.stringify({ baseUrl, model, contextWindow }));
    } catch {
      persisted = false;
    }
    try {
      if (apiKey) sessionStorage.setItem(llmKeyKey, JSON.stringify({ baseUrl, apiKey }));
      else sessionStorage.removeItem(llmKeyKey);
    } catch {
      persisted = false;
    }
    return persisted;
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
