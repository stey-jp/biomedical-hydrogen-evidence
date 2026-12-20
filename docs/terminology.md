# 医学用語・水素論文ナビ接続仕様 v1

正本は [OpenAPI](openapi.yaml)。同じコミットの [入力](../fixtures/navi/requests.json)、[成功・エラー応答](../fixtures/navi/responses.json)、[MCP用リクエスト](../fixtures/navi/mcp.mjs) を使用する。ブランチ名を固定版の代わりに使わない。検索は JSON POST に統一し、旧 GET 検索は廃止した。

## 接続テスト

Node 22.13 以降で `npm ci && npm run navi:dev` を実行する。接続先はローカルループバックの `http://127.0.0.1:8793`。D1互換のインメモリSQLiteに合成データを読み込み、Workerと同じルーターで処理する。終了時にデータを破棄する。応答ヘッダーは `X-Synthetic-Test-Only: true`。公開環境への投入は禁止。

```sh
curl -sS -H 'Content-Type: application/json' http://127.0.0.1:8793/api/v1/search \
  --data '{"locale":"ja","query":"水素吸入 左手のしびれ","rareDiseaseOnly":true}'
```

この例は `test-left` のみ。指定難病を外すと `test-background` も一致する。病名が背景にあるだけの研究は指定難病対象として確定しない。合成辞書の版は `0000000000000001`。実データで使うIDは必ず候補から取得する。外部サイトのブラウザからはナビ側のサーバーを介して接続する。ワイルドカードCORSを許可しない。クライアントや中継サーバーでも検索本文・URLパラメータ・応答を記録、永続化、解析送信しない。

- 候補は最大6件。入力欄の未選択部分だけを `query` とし、選択時は `replaceRange` のUTF-16区間を除く。既存条件の補完では `replaceGroupIndex` にあるグループを置換する。候補選択も事前のnormalizeも任意。
- 1リクエストは16 KiB、入力200 UTF-16単位、6グループ、1グループ4項、合計12項まで。複数グループはAND。同じ研究中の別の根拠行を組み合わせて一つの症状と部位の組を作らない。両手は `side=bilateral`。手足は2項の `any` を初期値とし、両方を求める場合は `all` にする。同じ患者の症状とは限らない。
- 研究の並び順は出版年・公開IDの降順。次ページでは条件を変えず `nextCursor` を渡す。検索条件の変更時と `cursor_expired` 後は先頭から再検索する。`route_conflict` は明示した投与経路と入力語を確認する。400の入力は修正し、429では自動連打を避け、503は件数不明として扱う。
- `corpusState=empty` は公開論文未収録。`coverage=partial` は確認できた範囲、`unavailable` は判定不能。両方ともゼロ件と断定しない。通信失敗時も同様。`omitSide` ではsideを、`omitBodyPart` では組のbodyPartIdを取り除く。`keywordSearch` では元の語句を `query` に戻し、対象のグループを外して `keywordOnly:true` を指定する。指定難病判定は診断や助成対象の判定に使用しない。
- 公開 `/mcp` は同じ検証・検索・公開条件を使用する。検索は既定5、上限10件。候補・正規化・用語・出典は `suggest_medical_terms`、`normalize_medical_terms`、`get_medical_term`、`get_terminology_sources`。書き込みやreviewツールはない。

## 取得・検証・切り替え

外部資料を扱う場合は Python 3.9 以降と curl を使用。通常のCIはダンプを取得しない。

```sh
npm run db:migrate:local
npm run terms:fetch
npm run terms:normalize
npm run terms -- diff
npm run terms -- plan
npm run terms -- apply
npm run dev -- --port 8792
# 別のターミナルで実行
npm run terms:check
npm run db:plans:local
```

- `config/terminology/lock.json` は検証済み原本のURL、SHA-256、取得日と件数。版の更新では配布元・利用条件を再確認し、取得先と出典台帳を更新する。指定難病一覧のファイルは厚労省の索引から検出する。表の列構成、番号と開始月の範囲、未来日を点検する。変更時はnormalizeが停止するため、`.generated/sources/candidate.json` と旧台帳を比較し、原本の完全性と内容を確認後にlockを更新して再実行する。部分取得の台帳を採用しない。
- `.generated/terminology/` の `diff.json`、`review.json`、`retired.json` と版ごとの集計を確認する。別名衝突、参照切れ、廃止ID、外部資料の欠落、前回比10%超の減少で停止する。候補の原本と生成SQLはGit対象外。ステージングは冪等で、全表の予定件数と外部キーの検査後に有効版を1行で切り替える。復旧は `npm run terms -- restore <検証済み旧版>`。変更前の版を残す。これらはローカル専用コマンド。
- 毎週月曜03時UTCに既存Workerのcronで公開配布情報を確認する。`dictionary_checks` の `review` と `unknown` は再取得・確認対象。自動で版を切り替えない。公開用辞書の全量投入はD1無料枠の1日分の書き込みを超える。リモート作業時は [D1の使用量](https://developers.cloudflare.com/d1/platform/pricing/) を確認し、生成済みの分割ファイルを日ごとの余裕に合わせて順に投入する。検査と切り替えは最後に行う。CIやWebビルドで実行しない。

## 研究の公開と再索引

既存の手動レビューと権利確認後にのみ、管理用SQLで `publication_grants` にstudy_id、承認時のstudies.updated_at、公開を許可する根拠への参照を記録する。公開の根拠は論文の表示内容全体について確認する。旧版の承認は変更後に引き継がない。取消は該当grantを削除する。内容や関連データの訂正時はstudies.updated_atを更新する。

`terms -- plan` が生成する `<版>-index.sql` で、公開済みの構造化された対象疾患・評価項目の完全一致だけを再索引する。手動の対応は `study_terms` に研究の版、同一の対象を示す根拠の種別、位置、確認状態とともに登録する。複数疾患は別行。索引語だけでの組の確認、本文・背景の推測、未確認の自動昇格は禁止。指定難病の上位・下位への継承は行わない。全面的な評価を終えた範囲だけ `terminology_assessments` に記録する。版を更新したときは保留中・手動対応のIDと根拠を再確認する。元の論文とレビュー履歴は辞書の切り替えや復旧で変更しない。

## 検証結果と収録範囲

2026-12-20 の実辞書 `6590e97551942ac6`。各資料の行数は統合前。出典、版と権利区分は [データ台帳](../DATA_LICENSING.md) に記載した。

|資料|使用版|取込数|
|---|---|---:|
|MONDO|2026-12-01|31,828|
|NANDO|2026-12-18|2,965|
|SYMP|2026-07-30|895|
|MeSH 英語版|2027|2,317|
|Wikidata|2026-12-20 取得、外部ID照合済み|5|
|厚生労働省|令和8年4月時点|348|
|独自辞書|2026.12.20.1|43概念・57組|

統合後は疾患32,842、症状1,301、身体部位1,908。出典別の名称・別名・読みは日本語5,292、英語108,951、簡体字54、繁体字56。疾患の読みは2,472件（7.53%）。中国語と読みは部分収録。指定難病は336番号を照合し、残る12番号（18、79、154、162、229、234、253、291、319、320、322、327）は範囲や表記の確認待ち。制度上の対象外とは判定しない。

実論文は0件で、構造化疾患・評価項目・手動・索引の確定対応も各0件。2ページ目の一致、否定・背景・左右不明・別部位の除外、複数疾患の検証は合成データ。短い前方一致はローカルWorkerとD1で25回のHTTP測定時に中央値3.8 ms、95パーセンタイル5.7 ms。索引キー309,656件を範囲検索した結果であり、リモートの性能保証ではない。
