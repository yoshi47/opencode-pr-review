import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MENTION,
  GENERATED_MARKER,
  assertRef,
  renderCaller,
} from '../tools/caller-template.mjs';
import {
  assertNotDefaultBranch,
  assertValidBranch,
  hasForkProtection,
  parseArgs,
  validateRepo,
} from '../tools/install-caller.mjs';

const SHA = 'a'.repeat(40);
const ASSOCIATION = 'contains(fromJSON(\'["OWNER","MEMBER","COLLABORATOR"]\'), github.event.comment.author_association)';

function ifBlock(yaml) {
  const lines = yaml.split('\n');
  const start = lines.indexOf('    if: >-');
  const end = lines.indexOf(`    uses: yoshi47/opencode-pr-review/.github/workflows/review.yml@${SHA}`);
  assert.notEqual(start, -1);
  assert.ok(end > start);
  return lines.slice(start + 1, end).join('\n');
}

test('assertRef accepts main and a full SHA', () => {
  assert.doesNotThrow(() => assertRef('main'));
  assert.doesNotThrow(() => assertRef(SHA));
});

test('mention caller triggers on issue_comment and uses the mention guard', () => {
  const yaml = renderCaller({ ref: SHA, trigger: 'mention' });

  assert.ok(yaml.startsWith(`# ${GENERATED_MARKER}\n`));
  assert.match(yaml, /^on:\n  issue_comment:\n    types: \[created\]/m);
  assert.ok(yaml.includes(`contains(github.event.comment.body, '@${DEFAULT_MENTION}')`));
  assert.ok(yaml.includes('github.event.issue.pull_request'));
  assert.ok(yaml.includes("github.event.issue.state == 'open'"));
  assert.ok(yaml.includes(ASSOCIATION));
  assert.doesNotMatch(yaml, /^  pull_request:/m);
  assert.match(yaml, new RegExp(`review_ref: ${SHA}`));
  assert.match(yaml, new RegExp(`uses: yoshi47/opencode-pr-review/.github/workflows/review.yml@${SHA}`));
});

test('auto caller triggers on pull_request and keeps the same-repo guard', () => {
  const yaml = renderCaller({ ref: SHA, trigger: 'auto' });

  assert.match(yaml, /^on:\n  pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]/m);
  assert.ok(yaml.includes('github.event.pull_request.head.repo.full_name == github.repository'));
  assert.doesNotMatch(yaml, /issue_comment/);
  assert.match(yaml, /pr: \$\{\{ github.event.pull_request.number \}\}/);
});

test('both caller combines pull_request and issue_comment', () => {
  const yaml = renderCaller({ ref: SHA, trigger: 'both' });
  const condition = ifBlock(yaml);

  assert.match(yaml, /^  pull_request:/m);
  assert.match(yaml, /^  issue_comment:/m);
  assert.ok(condition.includes('github.event.pull_request.head.repo.full_name == github.repository'));
  assert.ok(condition.includes(ASSOCIATION));
  assert.match(condition, /\) \|\|/);
  assert.match(yaml, /pr: \$\{\{ github.event.pull_request.number \|\| github.event.issue.number \}\}/);
});

test('the if block keeps the folded scalar indentation', () => {
  for (const trigger of ['auto', 'mention', 'both']) {
    const lines = renderCaller({ ref: SHA, trigger }).split('\n');
    const start = lines.indexOf('    if: >-');
    const end = lines.indexOf(`    uses: yoshi47/opencode-pr-review/.github/workflows/review.yml@${SHA}`);

    assert.ok(end > start);
    for (const line of lines.slice(start + 1, end)) {
      assert.match(line, /^ {6}\S/);
    }
  }
});

test('mode, effort, and allow forks are rendered when set', () => {
  const yaml = renderCaller({
    ref: SHA,
    trigger: 'mention',
    mode: 'sync',
    effort: 'max',
    allowForks: true,
  });

  assert.match(yaml, /^      mode: sync$/m);
  assert.match(yaml, /^      effort: max$/m);
  assert.match(yaml, /^      allow_forks: true$/m);

  const defaultYaml = renderCaller({ ref: SHA, trigger: 'mention' });
  assert.doesNotMatch(defaultYaml, /allow_forks/);
});

test('renderCaller rejects an invalid ref', () => {
  for (const ref of ['', 'a'.repeat(39), 'A'.repeat(40), 'HEAD']) {
    assert.throws(() => renderCaller({ ref, trigger: 'mention' }), /ref must be/);
  }
});

test('renderCaller rejects an unknown trigger', () => {
  assert.throws(() => renderCaller({ ref: SHA, trigger: 'push' }), /trigger must be/);
});

test('renderCaller rejects an unknown mode or effort', () => {
  assert.throws(() => renderCaller({ ref: SHA, mode: 'fast' }), /mode must be/);
  assert.throws(() => renderCaller({ ref: SHA, effort: 'ultra' }), /effort must be/);
});

test('renderCaller rejects an invalid mention', () => {
  assert.throws(() => renderCaller({ ref: SHA, mention: 'bad name' }), /invalid mention/);
});

test('parseArgs collects repos and flags', () => {
  const { options, repos } = parseArgs([
    '--trigger', 'both',
    '--mode', 'sync',
    '--effort', 'max',
    '--allow-forks',
    '--force',
    '--dry-run',
    'yoshi47/one',
    'yoshi47/two',
  ]);

  assert.equal(options.trigger, 'both');
  assert.equal(options.mode, 'sync');
  assert.equal(options.effort, 'max');
  assert.equal(options.allowForks, true);
  assert.equal(options.force, true);
  assert.equal(options.dryRun, true);
  assert.deepEqual(repos, ['yoshi47/one', 'yoshi47/two']);
});

test('parseArgs rejects an unknown option or a missing value', () => {
  assert.throws(() => parseArgs(['--nope']), /unknown option/);
  assert.throws(() => parseArgs(['--trigger']), /requires a value/);
});

test('validateRepo accepts owner/repo and rejects the rest', () => {
  assert.doesNotThrow(() => validateRepo('yoshi47/foo'));
  assert.throws(() => validateRepo('foo'), /invalid repository/);
  assert.throws(() => validateRepo('foo/bar/baz'), /invalid repository/);
  assert.throws(() => validateRepo('foo bar/baz'), /invalid repository/);
  assert.throws(() => validateRepo('../foo'), /invalid repository/);
  assert.throws(() => validateRepo('foo/..'), /invalid repository/);
});

test('hasForkProtection requires both the workflow input and the script guard', () => {
  const workflow = '      allow_forks:';
  const script = 'const allowForks = process.env.ALLOW_FORKS === \'true\';\npr.head?.repo?.full_name';

  assert.equal(hasForkProtection(workflow, script), true);
  assert.equal(hasForkProtection('', script), false);
  assert.equal(hasForkProtection(workflow, 'ALLOW_FORKS'), false);
  assert.equal(hasForkProtection(workflow, 'pr.head?.repo?.full_name'), false);
});

test('assertNotDefaultBranch refuses the default branch', () => {
  assert.doesNotThrow(() => assertNotDefaultBranch('chore/x', 'main'));
  assert.throws(() => assertNotDefaultBranch('main', 'main'), /default branch/);
});

test('assertValidBranch rejects invalid ref names', () => {
  assert.doesNotThrow(() => assertValidBranch('chore/add-pr-review'));
  assert.throws(() => assertValidBranch('bad branch'), /invalid branch name/);
});
