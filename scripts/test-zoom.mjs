import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foxreader-zoom-test-'));
  const bundlePath = path.join(tempRoot, 'zoomWheel.mjs');

  try {
    await esbuild.build({
      entryPoints: [path.resolve('src/shared/zoomWheel.ts')],
      outfile: bundlePath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
    });

    const {
      clampMarkdownScale,
      clampPdfZoom,
      isEditableShortcutTarget,
      WheelZoomAccumulator,
    } = await import(pathToFileURL(bundlePath).toString());

    // 1. PDF zoom clamping
    assert.equal(clampPdfZoom(0.1), 0.25);
    assert.equal(clampPdfZoom(4.5), 3.0);
    assert.equal(clampPdfZoom(1.1 + 0.1), 1.2);
    assert.equal(clampPdfZoom(Number.NaN), 1.0);
    assert.equal(clampPdfZoom(Number.POSITIVE_INFINITY), 1.0);

    // 2. Markdown scale clamping
    assert.equal(clampMarkdownScale(40), 75);
    assert.equal(clampMarkdownScale(260), 200);
    assert.equal(clampMarkdownScale(114.6), 115);
    assert.equal(clampMarkdownScale(Number.NaN), 100);

    // 3. WheelZoomAccumulator discrete mouse wheel & line mode
    const acc = new WheelZoomAccumulator();
    assert.equal(acc.consume(0, 0, 1000), 0);
    assert.equal(acc.consume(Number.NaN, 0, 1000), 0);
    assert.equal(acc.consume(-100, 0, 1000), 1);
    assert.equal(acc.consume(120, 0, 1050), -1);
    assert.equal(acc.consume(-3, 1, 1100), 1);
    assert.equal(acc.consume(3, 1, 1150), -1);

    // 4. Trackpad pinch accumulation, sign flip, idle reset, and burst cap
    assert.equal(acc.consume(-12, 0, 2000), 0);
    assert.equal(acc.consume(-12, 0, 2020), 0);
    assert.equal(acc.consume(-10, 0, 2040), 1); // total -34 -> +1, remainder -4
    assert.equal(acc.consume(-25, 0, 2060), 0); // total -29
    assert.equal(acc.consume(-2, 0, 2080), 1); // total -31 -> +1, remainder -1

    // Sign flip discards small negative remainder
    assert.equal(acc.consume(20, 0, 2100), 0);
    assert.equal(acc.consume(10, 0, 2120), -1);

    // Idle reset (> 220ms) discards stale partial delta
    assert.equal(acc.consume(-25, 0, 3000), 0);
    assert.equal(acc.consume(-10, 0, 3300), 0); // 300ms gap -> reset, only -10

    // Large discrete mouse-wheel notches (|deltaY| >= 40) always emit a single step +/-1
    assert.equal(acc.consume(-200, 0, 3400), 1);
    assert.equal(acc.consume(200, 0, 3420), -1);

    // Fine trackpad burst cap: MAX_STEPS_PER_EVENT = 2 (accumulated -64 stays capped at +2)
    assert.equal(acc.consume(-29, 0, 4000), 0);
    assert.equal(acc.consume(-35, 0, 4020), 2);
    assert.equal(acc.consume(-29, 0, 4040), 1); // residual -4 + -29 = -33 -> +1

    // 5. Editable target guard
    assert.equal(isEditableShortcutTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableShortcutTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableShortcutTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableShortcutTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditableShortcutTarget({ tagName: 'DIV' }), false);
    assert.equal(isEditableShortcutTarget(null), false);

    console.log('ALL_ZOOM_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
