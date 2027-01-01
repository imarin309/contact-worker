# contact-worker

各サイトのお問い合わせフォームの送信を受け、Cloudflare Email Service の `send_email` バインディングでメールを送る Cloudflare Worker です。Cloudflare Pages Functions は `send_email` バインディングに対応していないため、サイト本体とは別の Worker にしています。

1 つの Worker で複数のサイトを受けられます。リクエストの `Origin` でサイト設定を引き、宛先、送信元、件名や本文のサイト名、Turnstile のシークレットを切り替えます。設定にない `Origin` は拒否します。

サイトごとの設定はすべて Cloudflare 側に置き、このリポジトリには書きません。

## 構成

- `src/index.ts` — 入力チェック、Turnstile 検証、メール送信
- `src/sites.ts` — サイト設定の読み込みと検索
- `wrangler.toml` — Worker 名と `send_email` バインディング（サイト固有の値は書かない）

## サイト設定

Cloudflare 側で次の 3 つを設定します。

| 設定 | 場所 |
| --- | --- |
| 環境変数 `SITES` | Worker の Settings → Variables and Secrets（種類は JSON） |
| Turnstile のシークレット | `wrangler secret put` で登録 |
| カスタムドメイン | Worker の Settings → Domains & Routes |

`SITES` はサイトの配列です。

```json
[
  {
    "origin": "https://example.com",
    "label": "example.com",
    "to": "contact@example.com",
    "from": "contact@example.com",
    "turnstileSecretName": "TURNSTILE_SECRET_EXAMPLE"
  }
]
```

| 項目 | 内容 |
| --- | --- |
| `origin` | フォームを置くサイトの `Origin`。末尾の `/` は付けない。`www` の有無などで複数あるなら 1 件ずつ登録する |
| `label` | 件名と本文に入るサイト名 |
| `to` / `from` | 宛先と送信元 |
| `turnstileSecretName` | Turnstile のシークレットを登録した名前（値は書かない） |

- `SITES` が JSON として読めないか、項目が欠けているときは、どのサイトも受け付けず、ログに `contact.sites_invalid` を出します。
- `wrangler.toml` の `keep_vars = true` は、ダッシュボードで設定した `SITES` をデプロイで消さないためのものです。外さないでください。
- 宛先は `wrangler.toml` で制限していません。Email Routing で検証済みのアドレスなら、どこにでも送れます。

## API 仕様

各サイトのフォームとの約束事です。変えるとフォームが動かなくなるため、互換性を保ってください。

`POST /` に `Content-Type: application/json` で送ります。

| 項目 | 必須 | 制限 |
| --- | --- | --- |
| `name` | | 100 文字以内 |
| `email` | ○ | 254 文字以内、メールアドレスの形式 |
| `subject` | | 200 文字以内 |
| `message` | ○ | 5000 文字以内、空白のみは不可 |
| `turnstileToken` | ○ | 2000 文字以内 |

文字数は JavaScript の `String.length`（UTF-16 のコード単位）で数えます。

成功すると 200 `{"ok":true}`、失敗すると `{"error":"<コード>"}` を返します。

| ステータス | コード | 原因 |
| --- | --- | --- |
| 405 | `method_not_allowed` | `POST` と `OPTIONS` 以外 |
| 400 | `invalid_content_type` | `Content-Type` が JSON でない |
| 403 | `invalid_origin` | 登録されていない `Origin` |
| 400 | `invalid_json` | JSON として読めない |
| 400 | `invalid_input` | 入力チェックに失敗 |
| 403 | `turnstile_failed` | Turnstile の検証に失敗、またはシークレットが未登録 |
| 500 | `email_failed` | メール送信に失敗 |

`OPTIONS` は、登録済みの `Origin` なら 204、それ以外なら 403 をボディなしで返します。

## コマンド

```bash
pnpm install    # 依存関係のインストール
pnpm dev        # ローカルで起動（wrangler dev、http://localhost:8787）
pnpm typecheck  # 型チェック
pnpm test       # テスト（Turnstile とメール送信は偽物に差し替える）
pnpm run deploy # 本番デプロイ（wrangler deploy）
```

ローカルでは、`.dev.vars.example` を `.dev.vars` にコピーして使います。`SITES` は JSON 文字列で書きます。

## 自動デプロイ

`main` にマージすると、GitHub Actions（`.github/workflows/ci.yml`）が型チェック、テスト、ビルドの確認のあとに本番へデプロイします。PR ではデプロイ以外を実行します。

GitHub の Settings → Secrets and variables → Actions に、次の 2 つを登録しておきます。

| シークレット | 内容 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 「Edit Cloudflare Workers」テンプレートで作った API トークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare のアカウント ID |

依存関係は Dependabot が週 1 回確認し、更新の PR を作ります。マージするとそのまま本番に反映されるので、内容を確認してからマージしてください。

## 動作確認

Turnstile のトークンが無効なので、`turnstile_failed` が返れば正常です。`example.com` は登録済みのサイトに置き換えてください。

```bash
curl -X POST https://api.example.com \
  -H "Content-Type: application/json" \
  -H "Origin: https://example.com" \
  -d '{"name":"test","email":"test@example.com","message":"test","turnstileToken":"dummy"}'
```

シークレットが未登録でも同じ応答になります。`pnpm exec wrangler tail` でログを見て、`contact.turnstile_secret_missing` や `contact.sites_invalid` が出ていないことも確認してください。

## 手順書

- [サイトの追加手順](docs/add-site.md) — Cloudflare の設定から本番での確認まで
- [独自ドメインのアドレスから返信する](docs/reply-from-domain.md) — Gmail と iPhone の設定

## 初めてデプロイするとき

`SITES` とシークレットは、Worker ができてから設定します。

1. `pnpm run deploy` で Worker を作る（この時点ではどのサイトも受け付けない）
2. [サイトの追加手順](docs/add-site.md) をサイトごとに行う
