import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUPPORTED_OPEN_FILE_EXTENSIONS = new Set(['.pdf', '.md', '.markdown']);

export interface ExtractOpenFileOptions {
  isPackaged?: boolean;
  workingDirectory?: string;
  platform?: NodeJS.Platform;
  fileExists?: (filePath: string) => boolean;
}

function defaultFileExists(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function normalizeCandidateArg(rawArg: string, workingDirectory: string): string | null {
  let trimmed = rawArg.trim();
  if (!trimmed) return null;

  // Strip surrounding single or double quotes passed by shell wrappers
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || trimmed.startsWith('-')) return null;

  if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed);
    } catch {
      return null;
    }
  }

  const ext = path.extname(trimmed).toLowerCase();
  if (!SUPPORTED_OPEN_FILE_EXTENSIONS.has(ext)) {
    return null;
  }

  return path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(workingDirectory, trimmed);
}

/**
 * Extracts existing, deduplicated .pdf / .md / .markdown file paths from Electron argv or second-instance commandLine.
 */
export function extractOpenFilePaths(
  argv: string[],
  options: ExtractOpenFileOptions = {},
): string[] {
  const isPackaged = options.isPackaged ?? true;
  const workingDirectory = options.workingDirectory || process.cwd();
  const platform = options.platform ?? process.platform;
  const fileExists = options.fileExists ?? defaultFileExists;

  // Packaged app: argv[0] is FoxReader.exe; Dev app: argv[0] is electron.exe and argv[1] is app entry/root
  const startIndex = isPackaged ? 1 : 2;
  const results: string[] = [];
  const seen = new Set<string>();

  for (let i = startIndex; i < argv.length; i += 1) {
    const candidate = normalizeCandidateArg(argv[i] ?? '', workingDirectory);
    if (!candidate) continue;
    if (!fileExists(candidate)) continue;

    const dedupeKey = platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push(candidate);
  }

  return results;
}
