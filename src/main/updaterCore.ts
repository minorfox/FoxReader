import type { UpdateInstallMode } from '../shared/types.js';

export const ALLOWED_RELEASE_DOWNLOAD_PREFIX =
  'https://github.com/minorfox/FoxReader/releases/download/';

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export function isAllowedReleaseAssetUrl(url: string | undefined): url is string {
  return typeof url === 'string' && url.startsWith(ALLOWED_RELEASE_DOWNLOAD_PREFIX);
}

/**
 * Selects the matching installer/DMG asset and SHA256SUMS.txt for the current runtime mode.
 */
export function selectReleaseAsset(
  assets: ReleaseAsset[],
  mode: UpdateInstallMode,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { asset?: ReleaseAsset; checksumAsset?: ReleaseAsset } {
  const validAssets = assets.filter(
    (a) => typeof a?.name === 'string' && isAllowedReleaseAssetUrl(a.browser_download_url),
  );

  const checksumAsset = validAssets.find((a) => /^SHA256SUMS\.txt$/i.test(a.name.trim()));

  const effectiveMode: Exclude<UpdateInstallMode, 'dev'> =
    mode === 'dev'
      ? platform === 'win32'
        ? 'win-nsis'
        : arch === 'arm64'
          ? 'mac-arm64'
          : 'mac-x64'
      : mode;

  let asset: ReleaseAsset | undefined;
  if (effectiveMode === 'win-nsis') {
    asset =
      validAssets.find((a) => /^FoxReader\.Setup\..*\.exe$/i.test(a.name.trim())) ??
      validAssets.find((a) => /Setup.*\.exe$/i.test(a.name.trim()));
  } else if (effectiveMode === 'win-portable') {
    asset = validAssets.find(
      (a) => /^FoxReader\..*\.exe$/i.test(a.name.trim()) && !/Setup/i.test(a.name),
    );
  } else if (effectiveMode === 'mac-arm64') {
    asset = validAssets.find((a) => /arm64.*\.dmg$/i.test(a.name.trim()));
  } else {
    asset = validAssets.find((a) => /\.dmg$/i.test(a.name.trim()) && !/arm64/i.test(a.name));
  }

  return { asset, checksumAsset };
}

/**
 * Parses `sha256sum` output lines (`<64-hex>  <filename>` or `<64-hex> *<filename>`).
 */
export function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const fileName = match[2].trim().replace(/^\.\//, '');
    if (fileName) {
      map.set(fileName, hash);
      map.set(fileName.toLowerCase(), hash);
      const dotted = fileName.replace(/\s+/g, '.');
      if (dotted !== fileName) {
        map.set(dotted, hash);
        map.set(dotted.toLowerCase(), hash);
      }
    }
  }
  return map;
}

/**
 * Returns electron-builder NSIS silent-update arguments:
 * - `--updated`: waits/stops running app instances in `$INSTDIR`, preserves shortcuts, and keeps user data
 * - `/S`: silent install (automatically reuses HKCU/HKLM `InstallLocation` including custom directories)
 * - `--force-run`: relaunches the app as the normal user after assisted (`oneClick: false`) silent install
 */
export function buildWindowsNsisSilentArgs(): string[] {
  return ['--updated', '/S', '--force-run'];
}

const SECTION_LABEL_MAP: Record<string, string> = {
  added: '新增',
  improved: '优化',
  changed: '调整',
  fixed: '修复',
  removed: '移除',
  security: '安全',
};

function normalizeReleaseSummaryLines(lines: string[]): string | undefined {
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    const subMatch = /^###\s+(.+)$/.exec(trimmed);
    if (subMatch) {
      const key = subMatch[1].trim().toLowerCase();
      out.push(`### ${SECTION_LABEL_MAP[key] ?? subMatch[1].trim()}`);
      continue;
    }
    out.push(trimmed);
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  if (out.length === 0) return undefined;
  return out.join('\n').slice(0, 2400).trim();
}

/**
 * Extracts concise major-change notes from a GitHub Release body, omitting boilerplate
 * download tables and OS gatekeeper instructions.
 */
export function extractReleaseSummary(rawBody: string | undefined): string | undefined {
  if (!rawBody || !rawBody.trim()) return undefined;
  const lines = rawBody.replace(/\r\n/g, '\n').split('\n');

  const explicitIdx = lines.findIndex((line) =>
    /^##\s+(?:本次更新内容|更新内容|更新说明|What's Changed|Changelog)/i.test(line.trim()),
  );
  if (explicitIdx >= 0) {
    const collected: string[] = [];
    for (let i = explicitIdx + 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (/^##\s+/.test(trimmed) || /^\*\*Full Changelog\*\*:/i.test(trimmed)) {
        break;
      }
      collected.push(lines[i]);
    }
    const normalized = normalizeReleaseSummaryLines(collected);
    if (normalized) return normalized;
  }

  // Fallback for releases without an explicit summary section: strip boilerplate download/help blocks
  const filtered: string[] = [];
  let skippingBoilerplate = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+按系统选择下载/.test(trimmed) || /^###\s+首次打开提示说明/.test(trimmed)) {
      skippingBoilerplate = true;
      continue;
    }
    if (skippingBoilerplate && /^##\s+/.test(trimmed)) {
      skippingBoilerplate = false;
    }
    if (skippingBoilerplate) continue;
    if (/^请在下方\s+\*\*Assets\*\*/.test(trimmed)) continue;
    if (/^\|.*\|$/.test(trimmed)) continue;
    if (/^\*\*Full Changelog\*\*:/i.test(trimmed)) continue;
    filtered.push(line);
  }

  return normalizeReleaseSummaryLines(filtered);
}
