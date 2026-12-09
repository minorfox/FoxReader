import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foxreader-llm-test-'));
  const dataDir = path.join(tempRoot, 'FoxReaderData');
  const dbBundlePath = path.join(tempRoot, 'database.mjs');
  const settingsBundlePath = path.join(tempRoot, 'settings.mjs');
  const llmBundlePath = path.join(tempRoot, 'llmCore.mjs');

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
        entryPoints: [path.resolve('src/main/settings.ts')],
        outfile: settingsBundlePath,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
      }),
      esbuild.build({
        entryPoints: [path.resolve('src/main/llmCore.ts')],
        outfile: llmBundlePath,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
      }),
    ]);

    const { FoxReaderDatabase } = await import(pathToFileURL(dbBundlePath).toString());
    const { SettingsManager, maskApiKey } = await import(pathToFileURL(settingsBundlePath).toString());
    const {
      buildChatCompletionsUrl,
      buildModelsUrl,
      extractExecutableFromWindowsCommand,
      extractThinkBlocks,
      listOpenAiModels,
      normalizeAllowedExternalUrl,
      rankOpenAiModels,
      streamOpenAiChatCompletion,
      testOpenAiConnection,
    } = await import(pathToFileURL(llmBundlePath).toString());

    // 1. URL endpoint normalization & external URL validation
    for (const presetUrl of [
      'https://open.bigmodel.cn/usercenter/apikeys',
      'https://cloud.siliconflow.cn/account/ak',
      'https://platform.deepseek.com/api_keys',
      'https://bailian.console.aliyun.com/',
      'https://platform.moonshot.cn/console/api-keys',
      'https://platform.openai.com/api-keys',
      'https://ollama.com/download',
    ]) {
      assert.equal(normalizeAllowedExternalUrl(`  ${presetUrl}  `), presetUrl);
    }
    assert.throws(() => normalizeAllowedExternalUrl('file:///C:/Windows/System32/calc.exe'));
    assert.throws(() => normalizeAllowedExternalUrl('javascript:alert(1)'));
    assert.throws(() => normalizeAllowedExternalUrl('ms-msdt:id'));
    assert.throws(() => normalizeAllowedExternalUrl('   '));

    assert.equal(
      extractExecutableFromWindowsCommand(
        '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1',
      ),
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    );
    assert.equal(
      extractExecutableFromWindowsCommand(
        '"%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" -- "%1"',
        { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
      ),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    );
    assert.equal(
      extractExecutableFromWindowsCommand('C:\\Tools\\firefox.exe %1'),
      'C:\\Tools\\firefox.exe',
    );
    assert.equal(extractExecutableFromWindowsCommand('"C:\\App\\a.exe " %1'), null);
    assert.equal(extractExecutableFromWindowsCommand('not-an-executable --flag'), null);
    assert.equal(extractExecutableFromWindowsCommand('   '), null);
    assert.equal(
      buildChatCompletionsUrl('https://api.deepseek.com'),
      'https://api.deepseek.com/v1/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('https://api.deepseek.com/v1/'),
      'https://api.deepseek.com/v1/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('https://dashscope.aliyuncs.com/compatible-mode/v1'),
      'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('https://open.bigmodel.cn/api/paas/v4'),
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('https://ark.cn-beijing.volces.com/api/v3'),
      'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('http://127.0.0.1:11434'),
      'http://127.0.0.1:11434/v1/chat/completions',
    );
    assert.equal(
      buildChatCompletionsUrl('https://custom.example.com/proxy#'),
      'https://custom.example.com/proxy/chat/completions',
    );
    assert.equal(
      buildModelsUrl('https://dashscope.aliyuncs.com/compatible-mode/v1'),
      'https://dashscope.aliyuncs.com/compatible-mode/v1/models',
    );

    // 2. <think> block extraction
    const parsedThink = extractThinkBlocks('<think>Step 1\nStep 2</think>\n\nFinal answer [P.2].');
    assert.equal(parsedThink.reasoningMd, 'Step 1\nStep 2');
    assert.equal(parsedThink.contentMd, 'Final answer [P.2].');

    const explicitThink = extractThinkBlocks('Body text', 'Explicit reasoning');
    assert.equal(explicitThink.reasoningMd, 'Explicit reasoning');
    assert.equal(explicitThink.contentMd, 'Body text');

    // 3. SettingsManager multi-profile encryption & key preservation
    assert.equal(maskApiKey('sk-1234567890abcdef'), 'sk-1••••cdef');
    assert.equal(maskApiKey('short'), '••••••••');

    const userDataDir = path.join(tempRoot, 'userData');
    const mockCodec = {
      encrypt: (plain) => `mock:${Buffer.from(plain, 'utf-8').toString('hex')}`,
      decrypt: (stored) =>
        stored.startsWith('mock:') ? Buffer.from(stored.slice(5), 'hex').toString('utf-8') : stored,
    };
    const settingsMgr = new SettingsManager(userDataDir, mockCodec);
    const state1 = settingsMgr.saveLlmProfile({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-secret-deepseek-9999',
    });
    assert.equal(state1.profiles.length, 1);
    const p1Id = state1.profiles[0].id;
    assert.equal(state1.activeProfileId, p1Id);
    assert.equal(state1.profiles[0].hasApiKey, true);
    assert.equal(state1.profiles[0].apiKeyMasked, 'sk-s••••9999');

    // Editing model without passing apiKey preserves encrypted key
    const state2 = settingsMgr.saveLlmProfile({
      id: p1Id,
      name: 'DeepSeek Reasoner',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
    });
    assert.equal(state2.profiles[0].model, 'deepseek-reasoner');
    assert.equal(state2.profiles[0].hasApiKey, true);
    const creds1 = settingsMgr.getResolvedLlmCredentials(p1Id);
    assert.equal(creds1?.apiKey, 'sk-secret-deepseek-9999');

    // Verify key is encrypted in settings.json on disk
    const rawSettingsJson = fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf-8');
    assert.equal(rawSettingsJson.includes('sk-secret-deepseek-9999'), false);
    assert.equal(rawSettingsJson.includes('mock:'), true);

    // Add second profile (keyless Ollama), switch, and delete
    const state3 = settingsMgr.saveLlmProfile({
      name: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
      setActive: false,
    });
    assert.equal(state3.profiles.length, 2);
    assert.equal(state3.activeProfileId, p1Id);
    const p2Id = state3.profiles[1].id;
    const state4 = settingsMgr.setActiveLlmProfile(p2Id);
    assert.equal(state4.activeProfileId, p2Id);
    const state5 = settingsMgr.deleteLlmProfile(p2Id);
    assert.equal(state5.profiles.length, 1);
    assert.equal(state5.activeProfileId, p1Id);

    // 4. Local HTTP mock OpenAI server for SSE streaming, non-SSE JSON, 401, /models, & abort
    let serverMode = 'sse';
    const server = http.createServer(async (req, res) => {
      const reqUrl = req.url || '/';
      if (req.method === 'GET' && reqUrl.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'cmaas-qwen3.8-flash' },
              { id: 'text-embedding-v3' },
              { id: 'cosyvoice-v1' },
              { id: 'wanx-v1' },
              { id: 'qwen-plus' },
              { id: 'qwen-max' },
              { id: 'gpt-4o' },
              { id: 'deepseek-chat' },
            ],
          }),
        );
        return;
      }

      if (req.method === 'POST' && reqUrl.endsWith('/chat/completions')) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));

        if (req.headers.authorization === 'Bearer bad-key') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Invalid API key provided' } }));
          return;
        }

        if (!body.stream) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: body.model,
              choices: [{ message: { content: 'OK' } }],
            }),
          );
          return;
        }

        if (serverMode === 'json-fallback') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: body.model,
              choices: [
                {
                  message: {
                    reasoning_content: 'Thought non-stream',
                    content: 'Non-stream reply $x^2$',
                  },
                },
              ],
            }),
          );
          return;
        }

        if (serverMode === 'hang-after-first') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Partial chunk ' } }] })}\n\n`,
          );
          return; // Keep connection open until aborted
        }

        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(
          `data: ${JSON.stringify({ model: 'deepseek-r1', choices: [{ delta: { reasoning_content: '分析' } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ model: 'deepseek-r1', choices: [{ delta: { reasoning_content: '第2页' } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ model: 'deepseek-r1', choices: [{ delta: { content: '核心结论：见 [P.2]' } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ model: 'deepseek-r1', choices: [{ delta: { content: ' 与公式 $\\alpha + \\beta$。' } }] })}\n\n`,
        );
        res.end('data: [DONE]\n\n');
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`;

    try {
      const rankedDirect = rankOpenAiModels([
        'cmaas-qwen3.8-flash',
        'wanx-v1',
        'qwen-plus',
        'qwen-plus',
        'deepseek-chat',
      ]);
      assert.deepEqual(rankedDirect, [
        'deepseek-chat',
        'qwen-plus',
        'cmaas-qwen3.8-flash',
        'wanx-v1',
      ]);

      const modelsRes = await listOpenAiModels({ baseUrl: mockBaseUrl, apiKey: 'sk-test' });
      assert.equal(modelsRes.ok, true);
      assert.deepEqual(modelsRes.models, [
        'deepseek-chat',
        'gpt-4o',
        'qwen-max',
        'qwen-plus',
        'cmaas-qwen3.8-flash',
        'cosyvoice-v1',
        'text-embedding-v3',
        'wanx-v1',
      ]);

      const testOk = await testOpenAiConnection({
        baseUrl: mockBaseUrl,
        apiKey: 'sk-test',
        model: 'deepseek-chat',
      });
      assert.equal(testOk.ok, true);
      assert.equal(testOk.replyPreview, 'OK');

      const testBad = await testOpenAiConnection({
        baseUrl: mockBaseUrl,
        apiKey: 'bad-key',
        model: 'deepseek-chat',
      });
      assert.equal(testBad.ok, false);
      assert.match(testBad.error || '', /HTTP 401.*Invalid API key/);

      // SSE stream
      let streamedContent = '';
      let streamedReasoning = '';
      const sseRes = await streamOpenAiChatCompletion({
        baseUrl: mockBaseUrl,
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'Summarize' }],
        onDelta: ({ contentDelta, reasoningDelta }) => {
          if (contentDelta) streamedContent += contentDelta;
          if (reasoningDelta) streamedReasoning += reasoningDelta;
        },
      });
      assert.equal(sseRes.reasoning, '分析第2页');
      assert.equal(sseRes.content, '核心结论：见 [P.2] 与公式 $\\alpha + \\beta$。');
      assert.equal(streamedContent, sseRes.content);
      assert.equal(streamedReasoning, sseRes.reasoning);
      assert.equal(sseRes.model, 'deepseek-r1');

      // JSON non-SSE fallback
      serverMode = 'json-fallback';
      const fallbackRes = await streamOpenAiChatCompletion({
        baseUrl: mockBaseUrl,
        apiKey: '',
        model: 'ollama-model',
        messages: [{ role: 'user', content: 'Hi' }],
      });
      assert.equal(fallbackRes.reasoning, 'Thought non-stream');
      assert.equal(fallbackRes.content, 'Non-stream reply $x^2$');

      // Abort mid-stream
      serverMode = 'hang-after-first';
      const abortCtrl = new AbortController();
      let partial = '';
      setTimeout(() => abortCtrl.abort(new Error('USER_ABORTED')), 80);
      await assert.rejects(
        () =>
          streamOpenAiChatCompletion({
            baseUrl: mockBaseUrl,
            apiKey: 'sk-test',
            model: 'deepseek-chat',
            messages: [{ role: 'user', content: 'Abort test' }],
            signal: abortCtrl.signal,
            onDelta: ({ contentDelta }) => {
              if (contentDelta) partial += contentDelta;
            },
          }),
        /USER_ABORTED|AbortError/i,
      );
      assert.equal(partial, 'Partial chunk ');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // 5. FoxReaderDatabase paper_ai_messages CRUD & ON DELETE CASCADE
    const db = new FoxReaderDatabase(dataDir);
    const samplePdfPath = path.join(tempRoot, 'sample.pdf');
    fs.writeFileSync(samplePdfPath, '%PDF-1.4\n%%EOF\n', 'utf-8');
    const imported = await db.importPdfFile(samplePdfPath, null, dataDir);
    assert.equal(imported.status, 'imported');
    const paperId = imported.paper.id;

    const uMsg = db.appendPaperAiMessage({
      paperId,
      role: 'user',
      contentMd: '总结这篇论文',
      promptPreset: '全文速读总结',
    });
    const aMsg = db.appendPaperAiMessage({
      paperId,
      role: 'assistant',
      contentMd: '主要贡献见 [P.1]。',
      reasoningMd: '检索第一页',
      modelLabel: 'DeepSeek · deepseek-chat',
      promptPreset: '全文速读总结',
    });
    const msgs = db.listPaperAiMessages(paperId);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].id, uMsg.id);
    assert.equal(msgs[1].id, aMsg.id);
    assert.equal(msgs[1].modelLabel, 'DeepSeek · deepseek-chat');

    db.deletePaperAiMessage(uMsg.id);
    assert.equal(db.listPaperAiMessages(paperId).length, 1);

    db.clearPaperAiMessages(paperId);
    assert.equal(db.listPaperAiMessages(paperId).length, 0);

    // Cascade delete check
    db.appendPaperAiMessage({ paperId, role: 'user', contentMd: 'temp question' });
    await db.deletePaper(paperId, dataDir);
    assert.equal(db.listPaperAiMessages(paperId).length, 0);

    db.close();
    console.log('ALL_LLM_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
