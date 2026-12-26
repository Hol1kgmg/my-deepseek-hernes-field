---
status: 'accepted'
date: 2026-12-26
decision-makers: 'Hol1kgmg'
---

# Access をホスト名単位で掛け、Worker でも本人かを確かめる

## Context and Problem Statement

チャットは自分だけが使えなければならない。DeepSeek Harness（`dsh`）はコマンドを実行できるので、他人が入ると、会話を読まれるだけでなくコンテナを操作され、API の利用料も発生する。

Cloudflare Access の掛け方には、Worker 単位とホスト名単位がある。Worker 単位なら、その Worker に届くすべての URL が自動で保護される。しかし WebSocket の接続要求が 403 になる（[Cloudflare のドキュメント](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)）。`dsh` の画面は WebSocket で会話をやり取りするため、この方式では動かない。

ホスト名単位の保護は、指定したホスト名にしか効かない。別の URL が残っていれば、そこが認証を通らない入口になる。

## Decision

- 独自ドメイン `chat.hol1kgmg.com` に、ホスト名単位の Access を掛ける
- `workers.dev` とプレビューの URL は無効にする
- Worker でも Access の JWT の署名、発行元、宛先（AUD）、期限を検証し、メールアドレスを `ALLOWED_EMAIL` と照合する。設定が 1 つでも欠けていれば拒否する
- 検証を通るまで Durable Object を呼ばない。拒否したリクエストではコンテナが起動せず、課金もされない
- `ALLOWED_EMAIL` は秘密ではないが、リポジトリが public なので secret に置く

`dsh` 自身のログインは、Durable Object がコンテナ内で済ませ、Cookie をサーバー側で付ける。利用者のログインは Access の 1 回だけになる。その代わり、`dsh` の Cookie が持つ `SameSite=Strict` の防御が効かなくなるので、Worker が `Origin` と `Sec-Fetch-Site` で別サイトからのリクエストを拒否する。

## Consequences

- Good, because Access の設定を誤って公開状態にしても、Worker が拒否する
- Good, because Access のポリシーを広げても、`ALLOWED_EMAIL` 以外の人は入れない
- Bad, because メールアドレスを変えるときは、Access と Worker の 2 か所を直す必要がある
- Bad, because Access を作り直すと AUD が変わり、`ACCESS_AUD` を更新するまで自分も入れない

### Verification

- [x] ローカルで、未ログイン、別のメールアドレス、改ざんした JWT、別サイトの `Origin` がすべて 403 になり、コンテナが起動しない
- [x] ローカルで、WebSocket の接続要求も同じ条件で 403 になる
- [ ] 本番で、Access のログインから WebSocket の接続まで通る
- [ ] 本番で、`workers.dev` の URL から開けない

## Alternatives Considered

- **Worker 単位の Access**: URL の保護漏れは起きないが、WebSocket が使えない
- **Access だけに任せ、Worker では検証しない**: コードは減るが、Access の設定を 1 つ間違えただけで公開される
- **`dsh` のログインをそのまま使う**: 起動のたびに変わるトークンを、コンテナのログから取り出して開く必要がある
