# IG Harness fork の Cloudflare 運用

## 認証

この端末の同じOSユーザーで LINE Harness と IG Harness を運用する場合、Wrangler のユーザー単位の OAuth ログインは共有される。リポジトリごとにCloudflareのトークンを発行したり、LINE側のsecretをコピーしたりする必要はない。

IG Harness のリポジトリルートで実行する。

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler whoami
```

`whoami` のアカウントIDが既存LINE Harnessのアカウントと一致することを確認する。別アカウントやAPIトークンの環境変数で上書きされている場合は中断する。OAuthが失効した場合は、ユーザーが管理する対話端末で同じアカウントの認証を更新する。既存のLINE側にも影響するため、安易に `wrangler logout` を実行しない。別ユーザー・別ホストでは認証状態が引き継がれない。

OAuthの標準設定・ログの保存先はホームディレクトリにある。エージェントのサンドボックスが外部書き込みを制限する場合、認証更新や標準ログ生成に必要な権限を利用者に承認してもらう。認証ファイルの中身を読み出したり、リポジトリへ移したりしない。

## 新規デプロイ（LINEとは別サイト）

共有するのはCloudflareアカウントだけ。初回セットアップのウィザードが専用名を生成し、デプロイ状態に保存する。

| リソース | IG専用の命名 |
| --- | --- |
| Worker | `ig-harness-<suffix>` |
| D1 | `ig-harness-<suffix>` |
| R2 | `ig-harness-<suffix>-images` |
| 管理画面 Pages | `ih-admin-<suffix>` |
| Durable Object | IG Worker内の `TenantScheduler` |

`suffix` はウィザードが初回に生成するランダムな識別子。LINE の Worker、D1、R2、Pages、Webhook、既存ドメインを上書きしない。Cloudflareの利用枠と課金はアカウント内で共有されるため、上限に達していてもLINE側のリソース削除やプラン変更で解決しない。

Instagram Login用のMetaアプリとInstagramプロアカウントを準備する。[セルフホスト手順](manual/02-setup.md) を確認し、Instagram App Secret と長期アクセストークンを用意する。LINE Messaging APIの資格情報とは別物である。

初回に限り、対象のforkのルートで、利用者が管理する非公開の対話端末から以下を実行する。ウィザードは終了時にAPIキー等の秘密値を表示するので、エージェントの記録付きshellや共有画面では実行しない。

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler whoami
pnpm --filter create-ig-harness build
pnpm deploy:setup --repo-dir "$PWD"
```

ウィザードが作成した `pages.dev` 管理画面と `workers.dev` API のURLを確認する。管理画面のAPI接続先は新しいIG Workerであることを確認し、Meta側に設定するWebhookもそのWorker専用のURLとVerify Tokenを使用する。独自ドメインが必要な場合は別途明示的に設定する。既存サイトのドメインやWebhookを変更しない。

秘密値・再開用状態・デプロイ状態はGit管理外に置く。`.ig-harness-setup.json`、`.ig-harness-deployed.json`、`.ig-harness-config.json`、`.mcp.json`、`.env*` の秘密値を含む実ファイルをチャット・Git・ログに出力しない。失敗時は再開用状態を保ち、別名で再作成する前に既存IGリソースの状態を確認する。

## 更新

初回セットアップ完了後は、新規setupを再実行せず、保存されたIG専用デプロイ状態から対象を確認して更新する。状態ファイルにはAPIキー等が含まれるので、内容全体を表示せず、必要な非秘密のリソース名とIDのみ確認する。LINEのリソースが対象に含まれる場合は中断する。

```sh
pnpm exec wrangler whoami
pnpm install --frozen-lockfile
pnpm --filter create-ig-harness build
pnpm deploy:update --repo-dir "$PWD"
```

本番更新の前に対象IG D1のバックアップとmigration履歴を確認する。更新後はIG Workerのhealth、Pagesの管理画面、ログイン、Instagramの接続状態を確認する。直接 `pnpm deploy:worker` や `pnpm db:migrate` を実行するとテンプレートの設定が使われる可能性があるため、通常の運用は保存された専用リソースを選ぶinstallerに統一する。

コミット・push・デプロイは別操作。既存のLINE Harnessは変更対象にしない。
