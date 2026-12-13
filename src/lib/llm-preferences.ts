import { emptyLlmConfig, parseContextWindow, parseLlmConnection, type LlmConfig } from './llm';

const llmConfigKey = 'im-the-emperor.llm-config';
const legacyLlmKey = 'im-the-emperor.llm-api-key';

export function loadLlmPreferences(): LlmConfig {
  try {
    const saved = JSON.parse(localStorage.getItem(llmConfigKey) ?? 'null');
    if (typeof saved?.baseUrl !== 'string' || typeof saved.model !== 'string') return emptyLlmConfig;

    const config = {
      baseUrl: saved.baseUrl,
      model: saved.model,
      contextWindow: parseContextWindow(saved.contextWindow) ?? emptyLlmConfig.contextWindow,
      apiKey: '',
    };
    if (Object.hasOwn(saved, 'apiKey')) {
      return { ...config, apiKey: parseLlmConnection(saved).connection?.apiKey ?? '' };
    }

    try {
      const legacy = JSON.parse(sessionStorage.getItem(legacyLlmKey) ?? 'null');
      if (legacy?.baseUrl === config.baseUrl) {
        const connection = parseLlmConnection(legacy).connection;
        if (connection?.apiKey) {
          config.apiKey = connection.apiKey;
          saveLlmPreferences(config);
        }
      }
    } catch {
      // The rest of the configuration is still usable if session storage is unavailable.
    }
    return config;
  } catch {
    return emptyLlmConfig;
  }
}

export function saveLlmPreferences(config: LlmConfig) {
  try {
    localStorage.setItem(llmConfigKey, JSON.stringify(config));
  } catch {
    return false;
  }

  try {
    sessionStorage.removeItem(legacyLlmKey);
  } catch {
    // A saved configuration takes precedence over any legacy key.
  }
  return true;
}
