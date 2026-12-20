# ステージングの医学用語と掲載管理

辞書と用語解釈は main の 3e20e26f3920616c902a1de633ca57b0d27facba が基準。辞書は専用の D1 バインディング `TERMS`、論文と審査履歴は従来の `DB` を使う。ステージングの公開単位は現在有効な `navi_publications` の承認。POST の検索・著者一覧にも同じ掲載範囲を適用する。従来の GET の経路は維持する。

構造化検索は承認済みの condition.value に対応する単一の曖昧さのない用語を照合する。表題から病名や症状を推定しない。条件の組み合わせと指定難病を照合してからページを切り出す。網羅性を評価したデータがないため構造化条件の coverage は partial または unavailable。該当論文がないと断定しない。未解釈語は既存の全文検索で絞り込む。

## 辞書の配備

- `wrangler.staging.jsonc` の biomedical-terminology-staging だけに migrations-terms を適用する。既存の論文DBには医学用語のマイグレーションを適用しない。
- main の scripts/terminology/manage.mjs で作成した plan.json と各 SQL のチェックサムを照合する。今回の版は 6590e97551942ac6。番号順の辞書データ、検証、切り替えの順に適用する。論文の索引を変更する -index.sql は除外する。辞書ダンプをリポジトリに含めない。
- dictionary_active と dictionary_versions.validated を照合してから Worker を配備する。論文と承認履歴の件数、掲載 ID、承認済みの書誌と著者を配備前後で比較する。
