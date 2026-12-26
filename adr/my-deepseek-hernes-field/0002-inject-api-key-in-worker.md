---
status: 'accepted'
date: 2026-12-26
decision-makers: 'Hol1kgmg'
---

# DeepSeek の API キーをコンテナに置かず、Worker で付ける

## Context and Problem Statement

`dsh` は通常、環境変数や設定ファイルから API キーを読む。一方で `dsh` はエージェントなので、コンテナ内でファイルを読み、コマンドを実行できる。会話や Web 検索の結果に悪意のある指示が混ざると、キーを読み出され、外部に送られるおそれがある。履歴と一緒に R2 へ保存される可能性もある。

## Decision

- コンテナにはダミーのキーだけを渡す
- `api.deepseek.com` への HTTPS 通信を Containers の `interceptOutboundHttps` で Worker に通し、Worker がヘッダーのキーを本物に差し替える
- 宛先が `https://api.deepseek.com` でなければ、キーを付けずに拒否する。リダイレクトは追わない
- コンテナのインターネット接続は無効にし、ほかの宛先へは出られないようにする

## Consequences

- Good, because コンテナの中を読まれても、API キーは漏れない
- Good, because キーを替えるときに、履歴やイメージに触れなくてよい
- Bad, because コンテナに侵入されれば、キーは読めなくても、DeepSeek API を呼んで利用料を発生させることはできる
- Bad, because コンテナからパッケージの取得や `git clone` ができない。必要になったら、宛先を個別に許可する
- Bad, because `dsh` が API のホスト名や認証ヘッダーを変えると、`worker/src/egress.ts` の修正が要る

### Verification

- [x] ローカルの模擬サーバーに、差し替え後のキーが届く
- [x] コンテナの環境変数、プロセス、`/data`、`/tmp` に本物のキーがない
- [x] コンテナから `example.com` に接続できない
- [ ] 本物の DeepSeek API で応答が返る
- [ ] 本物の DeepSeek API で Web 検索が動く

## Alternatives Considered

- **キーを環境変数でコンテナに渡す**: 最も簡単だが、エージェントから読める
- **`dsh` の接続先を自作のプロキシに変える**: モデル API と Web 検索の両方の設定を変える必要があり、`dsh` の更新で壊れやすい
