import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foxreader-openfile-test-'));
  const bundlePath = path.join(tempRoot, 'openFileArgs.mjs');
  const mdFile = path.join(tempRoot, '论文 笔记_2026.md');
  const pdfFile = path.join(tempRoot, 'sample.PDF');
  const txtFile = path.join(tempRoot, 'ignore.txt');

  fs.writeFileSync(mdFile, '# Title\n\nBody\n', 'utf-8');
  fs.writeFileSync(pdfFile, '%PDF-1.4\n%%EOF\n', 'utf-8');
  fs.writeFileSync(txtFile, 'hello\n', 'utf-8');

  try {
    await esbuild.build({
      entryPoints: [path.resolve('src/main/openFileArgs.ts')],
      outfile: bundlePath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
    });

    const { extractOpenFilePaths } = await import(pathToFileURL(bundlePath).toString());

    // 1. Packaged Windows double-click with flags, quotes, Chinese + spaces, and ignored files
    const res1 = extractOpenFilePaths(
      [
        'C:\\Program Files\\FoxReader\\FoxReader.exe',
        '--updated',
        '--allow-file-access-from-files',
        `"${mdFile}"`,
        txtFile,
        path.join(tempRoot, 'does-not-exist.md'),
        pdfFile,
      ],
      { isPackaged: true, workingDirectory: tempRoot, platform: 'win32' },
    );
    assert.deepEqual(res1, [path.normalize(mdFile), path.normalize(pdfFile)]);

    // 2. Relative path resolved against second-instance workingDirectory + case-insensitive dedup on win32
    const res2 = extractOpenFilePaths(
      ['FoxReader.exe', '论文 笔记_2026.md', mdFile.toUpperCase()],
      { isPackaged: true, workingDirectory: tempRoot, platform: 'win32' },
    );
    assert.equal(res2.length, 1);
    assert.equal(res2[0].toLowerCase(), path.normalize(mdFile).toLowerCase());

    // 3. Dev mode skips argv[0] (electron) and argv[1] (app entry)
    const res3 = extractOpenFilePaths(
      ['electron.exe', mdFile, pdfFile],
      { isPackaged: false, workingDirectory: tempRoot, platform: 'win32' },
    );
    assert.deepEqual(res3, [path.normalize(pdfFile)]);

    // 4. file:// URI argument support
    const res4 = extractOpenFilePaths(
      ['FoxReader.exe', pathToFileURL(mdFile).toString()],
      { isPackaged: true, workingDirectory: tempRoot, platform: process.platform },
    );
    assert.deepEqual(res4, [path.normalize(mdFile)]);

    console.log('ALL_OPEN_FILE_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
