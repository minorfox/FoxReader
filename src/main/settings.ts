import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings } from '../shared/types.js';

interface StoredSettings {
  dataDir: string;
  connectorToken: string;
}

function generateConnectorToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

export class SettingsManager {
  private readonly settingsPath: string;
  private readonly defaultDataDir: string;
  private settings: StoredSettings;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.settingsPath = path.join(userDataDir, 'settings.json');
    this.defaultDataDir = path.join(userDataDir, 'FoxReaderData');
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
        const next: StoredSettings = {
          dataDir: validDir,
          connectorToken: hasValidToken ? parsed.connectorToken!.trim().toLowerCase() : generateConnectorToken(),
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
    };
    this.save(defaults);
    return defaults;
  }

  private save(next: StoredSettings): void {
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf-8');
  }

  public ensureDataDirStructure(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'pdfs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'snapshots'), { recursive: true });
  }

  public getSettings(): AppSettings {
    return { dataDir: this.settings.dataDir };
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
}
