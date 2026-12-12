import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildComment,
  buildPrompt,
  lensesFor,
  readChangedFile,
  readStream,
  truncateFiles,
} from '../scripts/lib.mjs';

test('lensesFor returns four general lenses', () => {
  assert.equal(lensesFor('general').length, 4);
  assert.deepEqual(
    lensesFor('general').map(lens => lens.id),
    ['correctness', 'tests', 'errors', 'security'],
  );
});

test('lensesFor returns the sync lenses', () => {
  assert.deepEqual(
    lensesFor('sync').map(lens => lens.id),
    ['upstream', 'local', 'consistency', 'injection'],
  );
});

test('lensesFor falls back to general for an unknown mode', () => {
  assert.equal(lensesFor('unknown')[0].id, 'correctness');
});

test('buildPrompt includes the lens, diff, and changed file', () => {
  const prompt = buildPrompt({
    lens: lensesFor('general')[0],
    pr: { number: 1, title: 'Add a thing' },
    diff: '-old\n+new',
    files: [{ filename: 'src/a.js', content: 'export const a = 1;' }],
  });
  assert.match(prompt, /正しさ/);
  assert.match(prompt, /-old/);
  assert.match(prompt, /src\/a\.js/);
  assert.match(prompt, /export const a = 1/);
});

test('buildComment includes the marker and sections', () => {
  const body = buildComment({
    pr: { number: 1, title: 'Add a thing' },
    sections: [{ title: '正しさ', body: '問題なし' }],
    model: 'deepseek-v4.1-flash',
  });
  assert.match(body, /<!-- opencode-pr-review -->/);
  assert.match(body, /### 正しさ/);
  assert.match(body, /問題なし/);
});

test('truncateFiles caps a large file', () => {
  const [file] = truncateFiles([{ filename: 'big', content: 'x'.repeat(60000) }]);
  assert.match(file.content, /truncated/);
  assert.ok(file.content.length < 60000);
});

test('readStream collects content from SSE chunks', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"OK"}}]}',
    '',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
    '',
    'data: [DONE]',
    '',
  ].join('\n');
  assert.equal(await readStream(new Response(sse, { status: 200 })), 'OK');
});

test('readStream rejects when no content arrives', async () => {
  const sse = 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n';
  await assert.rejects(() => readStream(new Response(sse, { status: 200 })), /no content/);
});

test('readChangedFile reads regular files and skips symlinks or outside paths', () => {
  const base = mkdtempSync(join(tmpdir(), 'review-files-'));
  const root = join(base, 'repo');
  mkdirSync(root);

  try {
    writeFileSync(join(root, 'ok.txt'), 'ok');
    writeFileSync(join(base, 'secret.txt'), 'secret');
    symlinkSync(join(root, 'ok.txt'), join(root, 'inside-link.txt'));
    symlinkSync(join(base, 'secret.txt'), join(root, 'outside-link.txt'));

    assert.equal(readChangedFile(root, 'ok.txt'), 'ok');
    assert.equal(readChangedFile(root, 'inside-link.txt'), null);
    assert.equal(readChangedFile(root, 'outside-link.txt'), null);
    assert.equal(readChangedFile(root, '../secret.txt'), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
