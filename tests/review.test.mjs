import assert from 'node:assert/strict';
import test from 'node:test';

import { buildComment, buildPrompt, lensesFor, truncateFiles } from '../scripts/lib.mjs';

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
