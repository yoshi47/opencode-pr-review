import {
  buildComment,
  buildPrompt,
  callLlm,
  githubRequest,
  lensesFor,
  readChangedFile,
  truncateFiles,
} from './lib.mjs';

const prNumber = Number(process.env.PR_NUMBER);
if (!prNumber) throw new Error('PR_NUMBER is not set');
if (!process.env.GITHUB_REPOSITORY) throw new Error('GITHUB_REPOSITORY is not set');
if (!process.env.OPENCODE_API_KEY) throw new Error('OPENCODE_API_KEY is not set');

const [owner, repo] = process.env.GITHUB_REPOSITORY.split('/');
const mode = process.env.MODE || 'general';
const model = process.env.OPENCODE_GO_MODEL || 'deepseek-v4.1-flash';
const effort = process.env.OPENCODE_GO_REASONING_EFFORT;
const allowForks = process.env.ALLOW_FORKS === 'true';

class SkipReview extends Error {}

try {
  const pr = await githubRequest(`/repos/${owner}/${repo}/pulls/${prNumber}`, process.env);

  if (!allowForks && pr.head?.repo?.full_name !== process.env.GITHUB_REPOSITORY) {
    throw new SkipReview(`skip: PR #${prNumber} is from ${pr.head?.repo?.full_name ?? 'an unknown fork'}`);
  }

  const files = await githubRequest(
    `/repos/${owner}/${repo}/pulls/${prNumber}/files?per_page=100`,
    process.env,
  );

  const diff = files
    .map(file => `--- a/${file.filename}\n+++ b/${file.filename}\n${file.patch ?? '(patch omitted)'}`)
    .join('\n\n');

  const changed = truncateFiles(
    files
      .filter(file => file.status !== 'removed')
      .map(file => {
        try {
          const content = readChangedFile(process.cwd(), file.filename);
          return content === null ? null : { filename: file.filename, content };
        } catch {
          return null;
        }
      })
      .filter(Boolean),
  );

  const sections = await Promise.all(
    lensesFor(mode).map(async lens => ({
      title: lens.title,
      body: await callLlm({
        prompt: buildPrompt({ lens, pr, diff, files: changed }),
        model,
        apiKey: process.env.OPENCODE_API_KEY,
        effort,
        session: `pr-review-${repo}-${prNumber}-${lens.id}`,
      }),
    })),
  );

  const body = buildComment({ pr, sections, model });
  const comments = await githubRequest(
    `/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100`,
    process.env,
  );
  const existing = comments.find(comment => (comment.body ?? '').includes('<!-- opencode-pr-review -->'));

  if (existing) {
    await githubRequest(`/repos/${owner}/${repo}/issues/comments/${existing.id}`, process.env, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    });
  } else {
    await githubRequest(`/repos/${owner}/${repo}/issues/${prNumber}/comments`, process.env, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  }

  console.log(`reviewed #${prNumber} (${mode}) with ${sections.length} lenses`);
} catch (e) {
  if (e instanceof SkipReview) {
    console.log(e.message);
  } else {
    console.error(`review failed: ${e.message}`);
    process.exitCode = 1;
  }
}
