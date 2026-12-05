import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

function sendRawHostRequest(port, pathName, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathName,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foxreader-connector-test-'));
  const dataDir = path.join(tempRoot, 'FoxReaderData');
  const dbBundlePath = path.join(tempRoot, 'database.mjs');
  const srvBundlePath = path.join(tempRoot, 'connectorServer.mjs');
  const settingsBundlePath = path.join(tempRoot, 'settings.mjs');

  try {
    await Promise.all([
      esbuild.build({
        entryPoints: [path.resolve('src/main/database.ts')],
        outfile: dbBundlePath,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        external: ['node:sqlite'],
      }),
      esbuild.build({
        entryPoints: [path.resolve('src/main/connectorServer.ts')],
        outfile: srvBundlePath,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
      }),
      esbuild.build({
        entryPoints: [path.resolve('src/main/settings.ts')],
        outfile: settingsBundlePath,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
      }),
    ]);

    const { FoxReaderDatabase } = await import(pathToFileURL(dbBundlePath).toString());
    const { ConnectorHttpServer } = await import(pathToFileURL(srvBundlePath).toString());
    const { SettingsManager } = await import(pathToFileURL(settingsBundlePath).toString());

    // Verify SettingsManager generates & resets 32-hex connectorToken
    const settingsMgr = new SettingsManager(path.join(tempRoot, 'userData'));
    const token1 = settingsMgr.getConnectorToken();
    assert.match(token1, /^[a-f0-9]{32}$/);
    const token2 = settingsMgr.resetConnectorToken();
    assert.match(token2, /^[a-f0-9]{32}$/);
    assert.notEqual(token2, token1);

    const db = new FoxReaderDatabase(dataDir);
    const folder = db.createFolder('Browser Imports', null);
    const importedEvents = [];

    const server = new ConnectorHttpServer({
      getAppVersion: () => '0.3.2',
      getDataDir: () => dataDir,
      getToken: () => settingsMgr.getConnectorToken(),
      getDatabase: () => db,
      onPaperImported: (res) => importedEvents.push(res),
    });

    const status = await server.start(0);
    assert.equal(status.running, true);
    assert.equal(status.host, '127.0.0.1');
    assert.ok(status.port > 0);
    const baseUrl = `http://127.0.0.1:${status.port}`;

    try {
      // 1. GET /api/ping works without token
      const pingRes = await fetch(`${baseUrl}/api/ping`);
      assert.equal(pingRes.status, 200);
      const pingJson = await pingRes.json();
      assert.equal(pingJson.ok, true);
      assert.equal(pingJson.version, '0.3.2');

      // 2. Host & non-extension Origin security checks
      const badHostRes = await sendRawHostRequest(status.port, '/api/ping', {
        Host: 'evil.example.com',
      });
      assert.equal(badHostRes.status, 403);

      const webOriginRes = await fetch(`${baseUrl}/api/ping`, {
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(webOriginRes.status, 403);

      const extOriginRes = await fetch(`${baseUrl}/api/ping`, {
        headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
      });
      assert.equal(extOriginRes.status, 200);
      assert.equal(
        extOriginRes.headers.get('access-control-allow-origin'),
        'chrome-extension://abcdefghijklmnop',
      );

      // 3. Token auth guard on /api/folders and /api/import
      const unauthFolders = await fetch(`${baseUrl}/api/folders`);
      assert.equal(unauthFolders.status, 401);

      const wrongTokenFolders = await fetch(`${baseUrl}/api/folders`, {
        headers: { 'X-FoxReader-Token': 'wrong-token' },
      });
      assert.equal(wrongTokenFolders.status, 401);

      const okFolders = await fetch(`${baseUrl}/api/folders`, {
        headers: { 'X-FoxReader-Token': token2 },
      });
      assert.equal(okFolders.status, 200);
      const okFoldersJson = await okFolders.json();
      assert.equal(okFoldersJson.ok, true);
      assert.equal(okFoldersJson.folders.length, 1);
      assert.equal(okFoldersJson.folders[0].id, folder.id);

      // 4. Reject non-PDF HTML login page payload (including >1KB early magic abort)
      const htmlImportRes = await fetch(`${baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-FoxReader-Token': token2,
        },
        body: `<html><body>Please log in ${'x'.repeat(4096)}</body></html>`,
      });
      assert.equal(htmlImportRes.status, 400);

      // 5. Valid PDF import with UTF-8 Base64 metadata
      const metaObj = {
        fileName: 'attention-paper.pdf',
        folderId: folder.id,
        title: 'Attention Is All You Need（中文注释测试）',
        authors: 'Ashish Vaswani, Noam Shazeer',
        year: 2017,
        arxivId: '1706.03762',
        venue: 'NeurIPS 2017',
      };
      const metaHeader = Buffer.from(JSON.stringify(metaObj), 'utf-8').toString('base64');
      const samplePdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf-8');

      const importRes = await fetch(`${baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-FoxReader-Token': token2,
          'X-FoxReader-Meta': metaHeader,
        },
        body: samplePdfBytes,
      });
      assert.equal(importRes.status, 200);
      const importJson = await importRes.json();
      assert.equal(importJson.ok, true);
      assert.equal(importJson.status, 'imported');
      assert.equal(importJson.paper.folderId, folder.id);
      assert.equal(importJson.paper.title, metaObj.title);
      assert.equal(importJson.metrics.bytes, samplePdfBytes.byteLength);
      assert.equal(typeof importJson.metrics.receiveMs, 'number');
      assert.equal(typeof importJson.metrics.saveMs, 'number');

      const savedPaper = db.getPaperById(importJson.paper.id);
      assert.equal(savedPaper.authors, metaObj.authors);
      assert.equal(savedPaper.year, 2017);
      assert.equal(savedPaper.arxivId, '1706.03762');
      assert.equal(savedPaper.venue, 'NeurIPS 2017');
      assert.equal(
        fs.existsSync(path.join(dataDir, 'pdfs', `${savedPaper.sha256}.pdf`)),
        true,
        'Managed PDF should exist in FoxReaderData/pdfs/',
      );
      assert.equal(importedEvents.length, 1);

      // 6. Duplicate detection on identical bytes
      const dupRes = await fetch(`${baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-FoxReader-Token': token2,
          'X-FoxReader-Meta': metaHeader,
        },
        body: samplePdfBytes,
      });
      assert.equal(dupRes.status, 200);
      const dupJson = await dupRes.json();
      assert.equal(dupJson.ok, true);
      assert.equal(dupJson.status, 'duplicate');

      // 7. No leftover .connector-tmp-* files in pdfs/
      const leftoverTemps = fs
        .readdirSync(path.join(dataDir, 'pdfs'))
        .filter((f) => f.startsWith('.connector-tmp-'));
      assert.deepEqual(leftoverTemps, []);
    } finally {
      await server.stop();
      db.close();
    }

    console.log('ALL_CONNECTOR_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
