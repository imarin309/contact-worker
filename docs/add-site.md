# サイトの追加手順

新しいサイトのフォームを contact-worker で受けるための手順です。`example.com` は追加するサイトに置き換えてください。

Worker がまだないときは、先に `pnpm run deploy` で作ります。すでに動いているなら、サイトの追加にデプロイは不要です。

ダッシュボードの項目名は 2026 年 12 月時点のものです。

## 1. メールを送れるようにする

Cloudflare のダッシュボードで設定します。

1. **Compute > Email Service > Email Sending > Onboard Domain** で `example.com` を追加する
2. **Email Routing > Destination Addresses** に、お問い合わせを受け取るアドレスを登録し、届いたメールから検証する

DMARC レコードがないドメインには、1 で `p=reject` が追加されます。ほかのサービスから `@example.com` 名義で送っているメールは、拒否されることがあります。

## 2. Turnstile のウィジェットを作る

ホスト名に `example.com` を登録し、2 つのキーを控えます。

| キー | 使う場所 | 公開 |
| --- | --- | --- |
| サイトキー | サイト側の環境変数（手順 6） | してよい |
| シークレットキー | Worker のシークレット（手順 3） | しない |

## 3. シークレットを登録する

```bash
pnpm exec wrangler login
pnpm exec wrangler secret put TURNSTILE_SECRET_EXAMPLE
```

値を聞かれたら、シークレットキーを貼ります。

## 4. `SITES` に追記する

Worker の **設定 > ランタイム変数とシークレット** で `SITES` を編集し、配列に 1 件足してデプロイします。「ビルドの変数とシークレット」は Worker から読めないので、間違えないでください。

```json
[
  {
    "origin": "https://example.com",
    "label": "example.com",
    "to": "手順 1 で検証したアドレス",
    "from": "contact@example.com",
    "turnstileSecretName": "TURNSTILE_SECRET_EXAMPLE"
  }
]
```

- 各項目の意味は [README](../README.md#サイト設定) を参照してください。
- 種類で JSON を選べなければ、テキストのままで構いません。
- URL をコピーすると `<https://example.com>` のように `<` `>` が付くことがあります。残っていると `invalid_origin` になります。
- 書き間違えると、既存のサイトも含めてすべて受け付けなくなります。

## 5. カスタムドメインを追加する

Worker の **設定 > Domains & Routes** で、Custom Domain として `api.example.com` を追加します。DNS レコードは自動で作られます。

ログを表示したまま、別のターミナルからリクエストを送ります。

```bash
pnpm exec wrangler tail
```

```bash
curl -X POST https://api.example.com -H "Content-Type: application/json" -H "Origin: https://example.com" -d '{"email":"test@example.com","message":"test","turnstileToken":"dummy"}'
```

| 応答 | ログ | 意味 |
| --- | --- | --- |
| `turnstile_failed` | `contact.turnstile_failed` だけ | 正常 |
| `turnstile_failed` | `contact.turnstile_secret_missing` | シークレットが未登録か、`turnstileSecretName` と名前が違う |
| `invalid_origin` | `contact.sites_invalid` | `SITES` が未設定か、JSON や項目に誤りがある |
| `invalid_origin` | なし | `origin` が一致していない |

既存のサイトにも同じリクエストを送り、`turnstile_failed` が返ることを確認します。

## 6. サイト側を公開する

1. サイトの本番環境に Turnstile のサイトキーを設定する。ビルド時に埋め込む変数（`NEXT_PUBLIC_` など）は、フォームを公開する前に設定する
2. フォームを公開する
3. 本番のフォームから送信し、`to` のアドレスに届くことを確認する

curl ではメール送信とシークレットキーの値の誤りまで確認できないため、3 は省略しないでください。`SITES` にないプレビュー環境などの `Origin` からは送信できません。

送信できないときは、`pnpm exec wrangler tail` のログを見ます。`contact.email_failed` なら、手順 1 の設定と `SITES` の `to` / `from` を見直してください。

届いたメールに `contact@example.com` から返信したいときは、[独自ドメインのアドレスから返信する](reply-from-domain.md) に進みます。
