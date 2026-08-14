import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

type LlmConfig = {
  apiUrl: string;
  apiKey: string;
  modelName: string;
};

type StoredSettings = {
  version: 3;
  llm: LlmConfig;
  updatedAt: string;
};

type LegacyStoredSettings = Partial<StoredSettings> & {
  version?: number;
  supabase?: unknown;
};

export type PublicLlmConfig = {
  apiUrl: string;
  modelName: string;
  hasApiKey: boolean;
};

function readableEnvironmentValue(value: string | undefined) {
  const normalized = value?.trim() || '';
  return normalized === '[SENSITIVE]' ? '' : normalized;
}

function validateApiUrl(apiUrl: string) {
  if (!apiUrl) return;
  const parsed = new URL(apiUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('LLM API URL must use http or https');
  }
}

export function createAppSettingsService({ dataDir }: { dataDir: string }) {
  const settingsFile = path.join(dataDir, 'settings.json');
  let settings: StoredSettings | null = null;

  function environmentConfig(): LlmConfig {
    return {
      apiUrl: readableEnvironmentValue(process.env.LLM_API_URL),
      apiKey: readableEnvironmentValue(process.env.LLM_API_KEY),
      modelName: readableEnvironmentValue(process.env.LLM_MODEL_NAME),
    };
  }

  function requireSettings() {
    if (!settings) throw new Error('App settings service is not initialized');
    return settings;
  }

  async function persist(next: StoredSettings) {
    const temporaryFile = `${settingsFile}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporaryFile, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    await rename(temporaryFile, settingsFile);
  }

  async function initialize() {
    await mkdir(dataDir, { recursive: true });
    let shouldPersist = false;
    try {
      const parsed = JSON.parse(await readFile(settingsFile, 'utf8')) as LegacyStoredSettings;
      settings = {
        version: 3,
        llm: {
          apiUrl: parsed.llm?.apiUrl?.trim() || '',
          apiKey: parsed.llm?.apiKey || '',
          modelName: parsed.llm?.modelName?.trim() || '',
        },
        updatedAt: parsed.version === 3 && !Object.prototype.hasOwnProperty.call(parsed, 'supabase')
          ? parsed.updatedAt || new Date().toISOString()
          : new Date().toISOString(),
      };
      shouldPersist = parsed.version !== 3 || Object.prototype.hasOwnProperty.call(parsed, 'supabase');
    } catch (error: any) {
      if (error?.code !== 'ENOENT') throw error;
      settings = {
        version: 3,
        llm: environmentConfig(),
        updatedAt: new Date().toISOString(),
      };
      shouldPersist = true;
    }

    if (shouldPersist) {
      await persist(requireSettings());
    }
    applyToProcessEnvironment();
  }

  function applyToProcessEnvironment() {
    const llm = requireSettings().llm;
    const values = {
      LLM_API_URL: llm.apiUrl,
      LLM_API_KEY: llm.apiKey,
      LLM_MODEL_NAME: llm.modelName,
    };
    Object.entries(values).forEach(([key, value]) => {
      if (value) process.env[key] = value;
      else delete process.env[key];
    });
  }

  function getPublic(): PublicLlmConfig {
    const llm = requireSettings().llm;
    return {
      apiUrl: llm.apiUrl,
      modelName: llm.modelName,
      hasApiKey: Boolean(llm.apiKey),
    };
  }

  function getLlmRuntime() {
    return { ...requireSettings().llm };
  }

  async function update({
    apiUrl,
    apiKey,
    modelName,
    clearApiKey = false,
  }: {
    apiUrl: string;
    apiKey?: string;
    modelName: string;
    clearApiKey?: boolean;
  }) {
    const current = requireSettings();
    const normalizedApiUrl = apiUrl.trim().replace(/\/$/, '');
    const normalizedModelName = modelName.trim();
    validateApiUrl(normalizedApiUrl);
    if (normalizedModelName.length > 120) throw new Error('LLM model name is too long');

    const next: StoredSettings = {
      version: 3,
      llm: {
        apiUrl: normalizedApiUrl,
        modelName: normalizedModelName,
        apiKey: clearApiKey ? '' : apiKey?.trim() || current.llm.apiKey,
      },
      updatedAt: new Date().toISOString(),
    };

    await persist(next);
    settings = next;
    applyToProcessEnvironment();
    return getPublic();
  }

  return {
    initialize,
    getPublic,
    getLlmRuntime,
    update,
  };
}
