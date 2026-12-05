import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  LlmProfile,
  LlmSettingsState,
  SaveLlmProfileInput,
} from '../shared/types.js';

export interface SecretCodec {
  encrypt: (plain: string) => string;
  decrypt: (stored: string) => string;
}

const DEFAULT_SECRET_CODEC: SecretCodec = {
  encrypt: (plain: string) => {
    if (!plain) return '';
    return `plain:${Buffer.from(plain, 'utf-8').toString('base64')}`;
  },
  decrypt: (stored: string) => {
    if (!stored) return '';
    if (stored.startsWith('plain:')) {
      return Buffer.from(stored.slice('plain:'.length), 'base64').toString('utf-8');
    }
    return stored;
  },
};

export function maskApiKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

interface StoredLlmProfile {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  encryptedApiKey: string;
  temperature?: number;
  updatedAt: number;
}

interface StoredSettings {
  dataDir: string;
  connectorToken: string;
  llmProfiles: StoredLlmProfile[];
  activeLlmProfileId: string | null;
}

function generateConnectorToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function normalizeHttpBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('API Base URL 不能为空。');
  }
  const hasHashPin = trimmed.endsWith('#');
  const bare = hasHashPin ? trimmed.slice(0, -1).trim() : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(bare);
  } catch {
    throw new Error('API Base URL 格式无效，需以 http:// 或 https:// 开头。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('API Base URL 仅支持 http:// 或 https:// 协议。');
  }
  return trimmed;
}

function parseStoredProfiles(rawProfiles: unknown): StoredLlmProfile[] {
  if (!Array.isArray(rawProfiles)) return [];
  const results: StoredLlmProfile[] = [];
  for (const item of rawProfiles) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : crypto.randomUUID();
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const baseUrl = typeof rec.baseUrl === 'string' ? rec.baseUrl.trim() : '';
    const model = typeof rec.model === 'string' ? rec.model.trim() : '';
    if (!name || !baseUrl || !model) continue;
    const encryptedApiKey = typeof rec.encryptedApiKey === 'string' ? rec.encryptedApiKey : '';
    const temperature =
      typeof rec.temperature === 'number' && Number.isFinite(rec.temperature)
        ? Math.min(2, Math.max(0, rec.temperature))
        : undefined;
    const updatedAt =
      typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now();
    results.push({
      id,
      name,
      baseUrl,
      model,
      encryptedApiKey,
      ...(temperature !== undefined ? { temperature } : {}),
      updatedAt,
    });
  }
  return results;
}

export class SettingsManager {
  private readonly settingsPath: string;
  private readonly defaultDataDir: string;
  private readonly secretCodec: SecretCodec;
  private settings: StoredSettings;

  constructor(userDataDir: string, secretCodec?: SecretCodec) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.settingsPath = path.join(userDataDir, 'settings.json');
    this.defaultDataDir = path.join(userDataDir, 'FoxReaderData');
    this.secretCodec = secretCodec ?? DEFAULT_SECRET_CODEC;
    this.settings = this.load();
    this.ensureDataDirStructure(this.settings.dataDir);
  }

  private load(): StoredSettings {
    if (fs.existsSync(this.settingsPath)) {
      try {
        const raw = fs.readFileSync(this.settingsPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StoredSettings>;
        const validDir =
          parsed.dataDir && typeof parsed.dataDir === 'string' && parsed.dataDir.trim().length > 0
            ? path.resolve(parsed.dataDir)
            : this.defaultDataDir;
        const hasValidToken =
          typeof parsed.connectorToken === 'string' && /^[a-f0-9]{32}$/i.test(parsed.connectorToken.trim());
        const llmProfiles = parseStoredProfiles(parsed.llmProfiles);
        const rawActiveId =
          typeof parsed.activeLlmProfileId === 'string' ? parsed.activeLlmProfileId.trim() : '';
        const activeLlmProfileId = llmProfiles.some((p) => p.id === rawActiveId)
          ? rawActiveId
          : (llmProfiles[0]?.id ?? null);

        const next: StoredSettings = {
          dataDir: validDir,
          connectorToken: hasValidToken ? parsed.connectorToken!.trim().toLowerCase() : generateConnectorToken(),
          llmProfiles,
          activeLlmProfileId,
        };
        if (!hasValidToken || validDir !== parsed.dataDir) {
          this.save(next);
        }
        return next;
      } catch {
        // Fall back to default settings if corrupted
      }
    }
    const defaults: StoredSettings = {
      dataDir: this.defaultDataDir,
      connectorToken: generateConnectorToken(),
      llmProfiles: [],
      activeLlmProfileId: null,
    };
    this.save(defaults);
    return defaults;
  }

  private save(next: StoredSettings): void {
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf-8');
  }

  private decryptStoredKey(encryptedApiKey: string): string {
    if (!encryptedApiKey) return '';
    try {
      return this.secretCodec.decrypt(encryptedApiKey).trim();
    } catch {
      return '';
    }
  }

  private toPublicProfile(stored: StoredLlmProfile): LlmProfile {
    const plain = this.decryptStoredKey(stored.encryptedApiKey);
    return {
      id: stored.id,
      name: stored.name,
      baseUrl: stored.baseUrl,
      model: stored.model,
      hasApiKey: plain.length > 0,
      apiKeyMasked: maskApiKey(plain),
      ...(stored.temperature !== undefined ? { temperature: stored.temperature } : {}),
      updatedAt: stored.updatedAt,
    };
  }

  public ensureDataDirStructure(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'pdfs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'snapshots'), { recursive: true });
  }

  public getSettings(): AppSettings {
    return {
      dataDir: this.settings.dataDir,
      llm: this.getLlmSettings(),
    };
  }

  public getDataDir(): string {
    return this.settings.dataDir;
  }

  public getConnectorToken(): string {
    return this.settings.connectorToken;
  }

  public resetConnectorToken(): string {
    const nextToken = generateConnectorToken();
    this.settings = {
      ...this.settings,
      connectorToken: nextToken,
    };
    this.save(this.settings);
    return nextToken;
  }

  public setDataDir(newDir: string): AppSettings {
    const resolved = path.resolve(newDir);
    this.ensureDataDirStructure(resolved);
    this.settings = {
      ...this.settings,
      dataDir: resolved,
    };
    this.save(this.settings);
    return this.getSettings();
  }

  public getLlmSettings(): LlmSettingsState {
    return {
      profiles: this.settings.llmProfiles.map((p) => this.toPublicProfile(p)),
      activeProfileId: this.settings.activeLlmProfileId,
    };
  }

  public getResolvedLlmCredentials(profileId?: string): { profile: LlmProfile; apiKey: string } | null {
    const targetId = profileId?.trim() || this.settings.activeLlmProfileId || '';
    const found =
      (targetId ? this.settings.llmProfiles.find((p) => p.id === targetId) : undefined) ??
      this.settings.llmProfiles[0];
    if (!found) return null;
    return {
      profile: this.toPublicProfile(found),
      apiKey: this.decryptStoredKey(found.encryptedApiKey),
    };
  }

  public saveLlmProfile(input: SaveLlmProfileInput): LlmSettingsState {
    const name = input.name.trim();
    const model = input.model.trim();
    if (!name) {
      throw new Error('请填写 API 源配置名称。');
    }
    if (!model) {
      throw new Error('请填写模型名称 (Model)。');
    }
    const baseUrl = normalizeHttpBaseUrl(input.baseUrl);
    const temperature =
      typeof input.temperature === 'number' && Number.isFinite(input.temperature)
        ? Math.min(2, Math.max(0, input.temperature))
        : undefined;

    const existingIdx = input.id
      ? this.settings.llmProfiles.findIndex((p) => p.id === input.id)
      : -1;
    const now = Date.now();
    const providedKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : undefined;

    let savedId: string;
    const nextProfiles = [...this.settings.llmProfiles];

    if (existingIdx >= 0) {
      const existing = nextProfiles[existingIdx];
      savedId = existing.id;
      let nextEncryptedKey = existing.encryptedApiKey;
      if (input.clearApiKey) {
        nextEncryptedKey = '';
      } else if (providedKey !== undefined && providedKey.length > 0) {
        nextEncryptedKey = this.secretCodec.encrypt(providedKey);
      }
      nextProfiles[existingIdx] = {
        id: existing.id,
        name,
        baseUrl,
        model,
        encryptedApiKey: nextEncryptedKey,
        ...(temperature !== undefined ? { temperature } : {}),
        updatedAt: now,
      };
    } else {
      savedId = crypto.randomUUID();
      const nextEncryptedKey =
        !input.clearApiKey && providedKey && providedKey.length > 0
          ? this.secretCodec.encrypt(providedKey)
          : '';
      nextProfiles.push({
        id: savedId,
        name,
        baseUrl,
        model,
        encryptedApiKey: nextEncryptedKey,
        ...(temperature !== undefined ? { temperature } : {}),
        updatedAt: now,
      });
    }

    const shouldActivate =
      input.setActive === true ||
      this.settings.activeLlmProfileId === null ||
      (existingIdx < 0 && input.setActive !== false);

    this.settings = {
      ...this.settings,
      llmProfiles: nextProfiles,
      activeLlmProfileId: shouldActivate ? savedId : this.settings.activeLlmProfileId,
    };
    this.save(this.settings);
    return this.getLlmSettings();
  }

  public deleteLlmProfile(profileId: string): LlmSettingsState {
    const nextProfiles = this.settings.llmProfiles.filter((p) => p.id !== profileId);
    const nextActive =
      this.settings.activeLlmProfileId === profileId
        ? (nextProfiles[0]?.id ?? null)
        : this.settings.activeLlmProfileId;
    this.settings = {
      ...this.settings,
      llmProfiles: nextProfiles,
      activeLlmProfileId: nextActive,
    };
    this.save(this.settings);
    return this.getLlmSettings();
  }

  public setActiveLlmProfile(profileId: string): LlmSettingsState {
    const exists = this.settings.llmProfiles.some((p) => p.id === profileId);
    if (!exists) {
      throw new Error('指定的 API 源配置不存在。');
    }
    this.settings = {
      ...this.settings,
      activeLlmProfileId: profileId,
    };
    this.save(this.settings);
    return this.getLlmSettings();
  }
}
