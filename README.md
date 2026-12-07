# opencode-pr-review

OpenCode Go の 4 レンズ PR レビューを GitHub Actions の reusable workflow として提供します。Claude Code の `pr-review-toolkit` と同じように、観点ごとに別の呼び出しを並列で走らせ、1 つの PR コメントに集約します。

- 認証: 呼び出し側の `OPENCODE_API_KEY`（OpenCode Console の service account key）
- モデル: 既定 `deepseek-v4.1-flash`、effort は `low` / `high` / `max`
- 投稿: PR 全体のコメント。approve はしません
- 更新: `<!-- opencode-pr-review -->` マーカー付きの既存コメントを更新します

## Setup

呼び出し側のリポジトリで secret を登録します。

```bash
gh secret set OPENCODE_API_KEY
```

## Caller workflow

`.github/workflows/pr-review.yml` を追加します。

```yaml
name: PR Review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

jobs:
  review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    uses: yoshi47/opencode-pr-review/.github/workflows/review.yml@main
    with:
      pr: ${{ github.event.pull_request.number }}
      mode: general
    secrets:
      OPENCODE_API_KEY: ${{ secrets.OPENCODE_API_KEY }}
    permissions:
      contents: read
      pull-requests: write
      issues: write
```

`if:` は fork からの PR を除外します。fork のコードを読ませたくない場合に外さないでください。

### Pin to a commit

`@main` は更新で中身が変わるため、本番では reusable workflow と `review_ref` を同じコミット SHA に固定します。

```yaml
uses: yoshi47/opencode-pr-review/.github/workflows/review.yml@<sha>
with:
  pr: ${{ github.event.pull_request.number }}
  mode: general
  review_ref: <sha>
```

レビュー用スクリプトを更新したときは、両方の SHA を同じタイミングで上げてください。

## Modes

`mode: general`（既定）の 4 レンズ:

- 正しさ
- テスト
- エラーハンドリング
- セキュリティ・保守性

`mode: sync` は upstream 同期 PR 用です。

- 上流の取り込み
- ローカル改変の保持
- 一貫性
- 創作・注入

## コスト

1 PR あたり 4 コール、各数千〜数万トークンです。DeepSeek V4.1 Flash は入力 $0.15 / 出力 $0.60 per 1M tokens（2026-12 時点）なので、週数件なら無視できる範囲です。

## セキュリティ

- レビューは `contents: read` / `pull-requests: write` / `issues: write` だけで動きます
- LLM には diff と変更ファイルの内容を渡します。ファイルは 50 KB/ファイル、合計 200 KB で打ち切ります
- 出力は PR コメントとして投稿するだけで、コードやシェルは実行しません

## ローカルでテスト

```bash
node --test tests/*.test.mjs
```
