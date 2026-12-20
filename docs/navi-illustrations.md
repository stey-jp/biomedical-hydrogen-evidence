# 水素論文ナビのイラスト付き解説

対象はステージングの [Aoki ほかの論文](https://doi.org/10.1186/2045-9912-2-12) 1件。PMID 22520831、[原著のライセンス](https://creativecommons.org/licenses/by/2.0/)。書誌の掲載承認と解説の公開承認を分ける。原題・著者・出典は書誌から取り込む。生成した解説に原文や内部記録を含めない。

## 準備

- 専用の `wrangler.staging.jsonc` を使用する。既存ステージングの論文DBに 0011 を追加する。辞書と本番DBは対象外。
- `OPENAI_NAVI_API_KEY` を対象WorkerのSecretに設定する。必要な権限はResponsesのWriteとImagesのRequest。モデルは `NAVI_TEXT_MODEL` と `NAVI_IMAGE_MODEL` で変更できる。
- 配置の正本は `config/navi/layout.json`。各領域は左上の座標、幅、高さの順。Node 26と sharp を使い `node scripts/navi-reference.mjs <woman-884.webp> <完成見本.png>` を実行する。sharpを別にインストールした場合は `SHARP_MODULE` にエントリの絶対パスを設定する。
- 生成した `.generated/navi/guide.svg` を目視し、同じ配置から作ったPNG・高解像度の画風見本・提供された完成見本を格納する `.generated/navi/references.sql` をステージングの論文DBだけに適用する。参照画像、要旨、キー、未承認画像を公開アセットやリポジトリに入れない。

## 生成と確認

1. 掲載審査で原著、再掲載条件、人の研究、水素水を確認し、書誌の掲載を承認する。同じトランザクションで生成待ちを1件登録する。既存の掲載分は処理しない。
2. 2分ごとのステージング専用処理で生成待ちを1件だけ取得する。要旨がなければ生成しない。OpenAI Responses APIで中学生向け日本語と6場面の指示を作成し、Images APIの編集で文字なしのWebPを1枚作る。Responses APIで文字混入、空白、場面、原著との整合性を検査する。判定は確認の補助に限定する。
3. 掲載中の一覧から当該論文を開き「状態を更新」を押す。検査報告、原著、全文章、重ね合わせのプレビューを確認する。問題があれば明示的に再生成する。途中停止後は20分経過してから操作できる。再生成には追加費用がかかる。自動再試行は行わない。
4. 確認者名と確認した版を指定して公開する。APIは承認済みの掲載イベントに一致する解説だけを返す。掲載撤回・書誌変更時に下書きと画像も削除される。古い処理結果は保存されない。
5. 生成ごとのモデル、利用量、停止工程は管理画面の認証下で `GET /api/review/v1/navi/explanations/{publicId}` の report に記録する。請求額は専用キーの利用明細で確認する。公開経路は `GET /api/v1/navi/studies/{publicId}` の追加フィールド explanation と `GET /api/v1/navi/illustrations/{publicId}/{revision}.webp`。閲覧・検索では外部AIを呼ばない。

この検証版の承認後に他論文向けのレイアウトと原著利用条件を個別に決める。3手順に合わない原著をこの形式に流し込まない。
