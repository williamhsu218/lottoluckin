import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppSettingsService } from './app-settings';

describe('app settings service', () => {
  it('persists LLM settings without returning the API key', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-settings-'));
    const service = createAppSettingsService({ dataDir });
    await service.initialize();

    const publicConfig = await service.update({
      apiUrl: 'https://example.com/v1/',
      apiKey: 'secret-key',
      modelName: 'example-model',
    });
    expect(publicConfig).toEqual({
      apiUrl: 'https://example.com/v1',
      modelName: 'example-model',
      hasApiKey: true,
    });
    expect(JSON.stringify(publicConfig)).not.toContain('secret-key');

    const reloaded = createAppSettingsService({ dataDir });
    await reloaded.initialize();
    expect(reloaded.getPublic()).toEqual(publicConfig);
  });

  it('preserves an existing key when the update leaves it blank and can clear it explicitly', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-settings-'));
    const service = createAppSettingsService({ dataDir });
    await service.initialize();
    await service.update({ apiUrl: 'https://example.com', apiKey: 'secret-key', modelName: 'model-a' });

    expect((await service.update({ apiUrl: 'https://example.com', apiKey: '', modelName: 'model-b' })).hasApiKey).toBe(true);
    expect((await service.update({ apiUrl: '', modelName: '', clearApiKey: true })).hasApiKey).toBe(false);
  });

  it('removes legacy Supabase runtime settings while preserving LLM settings', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-settings-'));
    const settingsFile = path.join(dataDir, 'settings.json');
    await writeFile(settingsFile, JSON.stringify({
      version: 2,
      llm: {
        apiUrl: 'https://example.com/v1',
        apiKey: 'llm-secret',
        modelName: 'example-model',
      },
      supabase: {
        url: 'https://legacy.supabase.co',
        publishableKey: 'legacy-publishable-key',
      },
      updatedAt: '2026-08-04T00:00:00.000Z',
    }));

    const service = createAppSettingsService({ dataDir });
    await service.initialize();

    expect(service.getPublic()).toEqual({
      apiUrl: 'https://example.com/v1',
      modelName: 'example-model',
      hasApiKey: true,
    });

    const persisted = JSON.parse(await readFile(settingsFile, 'utf8'));
    expect(persisted.version).toBe(3);
    expect(persisted).not.toHaveProperty('supabase');
    expect(JSON.stringify(persisted)).not.toContain('legacy-publishable-key');
  });
});
