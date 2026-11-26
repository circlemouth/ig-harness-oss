# IG Harness fork — 開発・デプロイ指示

- Cloudflareへのデプロイは [forkのCloudflare運用手順](docs/FORK_CLOUDFLARE_WORKFLOW.md) に従う。
- 同じ端末の LINE Harness と同じ Cloudflare アカウントの Wrangler OAuth 認証を再利用する。認証ファイルの複製・表示、ログアウト、APIトークンの新規発行を既定の手順にしない。
- Cloudflareアカウントだけを共有する。IG Harnessには専用の Worker、D1、R2、Pages プロジェクト、Durable Object、アプリのsecretを使用する。LINE Harnessの本番リソースやsecretは流用・変更しない。
- 初回はこのforkの `deploy:setup --repo-dir "$PWD"` を使用し、既存のIG環境は `deploy:update --repo-dir "$PWD"` で更新する。対象とアカウントを確認し、デプロイは明示的な依頼がある場合のみ実行する。
- 認証情報、Meta token、API key、デプロイ状態ファイル、バックアップ等をGit、チャット、実行ログに含めない。GitHubへのpushとCloudflareへのデプロイは別の操作とする。
