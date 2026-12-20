# Data Licensing

コードのlicenseと、収録データ・原文コンテンツの権利は同一ではありません。本書は各区分を分離して扱うための方針です。法的助言ではありません。

## Project-owned code

本repositoryで作成されたsource codeと設定は、repositoryのApache License 2.0に従います。既存licenseの権利を追加文言で制限しません。

## Project-created annotations

Projectが独自に作成した分類、検証メモ、provenance locator等には、由来と利用条件を記録します。第三者著作物を含むannotationには、その第三者の権利が残り得ます。

## Bibliographic metadata

Title、authors、DOI、PMID、journal等のmetadataはsourceごとのterms、database rights、適用法が異なり得ます。全metadataを無条件にApache-2.0またはCC BYとして宣言しません。sourceとrights statusを記録します。

Phase 2のPubMed、Europe PMC、Crossref候補はsource record URLとsource-specificなrights noteを保持します。Crossref recordにCreative Commons URLが明示される場合は対応するrights statusへ正規化しますが、metadata全体や論文本文へ同じlicenseが及ぶとは推定しません。PubMed/Europe PMCの出所だけを根拠に自由再配布可能とは判定しません。

## Author affiliations and contacts

著者所属は論文記載時点と現所属を区別し、source URLと確認状態を保存します。連絡先は研究機関・ORCID等で本人が職務上公開している情報に限定し、私的な連絡先や出典不明の情報は公開しません。`author_contacts.is_public = 1`の行だけを一般公開APIへ返し、情報が変更・削除された場合に追跡できるようsource URLと更新時刻を保持します。

掲載誌の`引用指標`には、CC0で提供されるOpenAlexの`2yr_mean_citedness`を使い、指標種別、基準年、OpenAlex source、取得時刻を分離して保存します。ClarivateのJournal Impact Factorではないため、公式JIFとは表示・データ上とも混同しません。

## Abstracts

Abstractは無条件に自由再配布可能とは仮定しません。sourceのlicenseが明確でないabstract全文は保存・再配布せず、必要な場合も検証目的の短いsnippetとlocatorを優先します。非公開review画面の要旨対訳は、候補の出版社と識別子に応じて出版社の公式API、PubMed、Europe PMC、Crossrefの優先順を切り替えて要求時だけ取得し、未収録時は残りの取得元、OpenAlex要旨インデックス、OpenAIRE Research Graphへfallbackします。要旨原文・DeepL訳ともD1やGitへ保存せずブラウザタブのmemoryへ一時保持します。タイトルのDeepL訳だけは原文hash付きでD1へcacheします。チェックしたブックマーク論文の口語訳を明示実行した場合だけ、取得した要旨を`store: false`でOpenAI Responses APIへ送信し、生成結果はD1へ保存しません。画面表示や外部provider処理は再配布許諾を意味せず、原資料のlicenseとprovider利用条件の確認を必要とします。

## Publisher content

出版社のtable、figure、supplement、本文等には出版社・著者・第三者の著作権が存在し得ます。Open Accessであることと、あらゆる条件で再配布できることを混同しません。

## Full text and PDFs

論文PDF、有料全文、出版社全文をGitHubへ保存しません。D1にも全文を保存しません。合法的なsourceへのURL、license、rights status、短いverification snippetを保存します。

## AI-extracted structured data

AIで抽出した値には、原資料の権利、抽出providerのterms、project annotationとしての性質が重なる場合があります。provider/model/prompt/schema versionとprovenanceを記録しますが、第三者由来の構造化データ全体を一律にApache-2.0やCC BYとは宣言しません。

Managed extractionへ入力するdocumentごとに、source license、rights status、外部provider処理の権限を個別確認します。`providerProcessingAuthorized: true`は、その入力をproviderへ送信する明示的な運用判断であり、source自体のlicense変更や再配布許可を表しません。source bundle、source本文、raw provider responseはD1へ保存せず、短い検証snippetだけを必要最小限に扱います。

## Rights status vocabulary

`cc_by`、`cc_by_nc`、`cc0`、`public_domain`、`restricted`、`unknown`を使用します。`unknown`は自由利用の意味ではありません。状態が明確になるまで保守的に扱います。

## Phase 1 fixtures

`fixtures/synthetic.sql`はproject-created synthetic test dataです。実在論文から抽出したものではなく、医療上の主張を表しません。

## Phase 2 discovery artifacts

Discovery manifestとD1 candidate tableは書誌metadata、source attribution、検索provenance、project-created screening hintを含みます。raw API response、Abstract、全文、PDFは保存しません。screening hintはsourceの主張ではなく、review順序付けのためのproject annotationです。

## Human review artifacts

Candidate/field review CSVはGit対象外のlocal artifactです。review resultとしてD1へ保存するのはdecision、理由、reviewer identifier、artifact hash、短いprovenance参照です。reviewer identifierは非公開監査情報とし、認証済みreview route/CSV以外の一般公開APIへ返しません。review作業でも論文全文、PDF、長いabstract、長い引用をIssueやPull Requestへ複製しません。

## 医学用語の出典と利用範囲

取得日は2026-12-20。各資料のURL、チェックサム、版は [取得台帳](config/terminology/lock.json) と [出典台帳](config/terminology/sources.json) に分離した。表の「可」は記載した抽出範囲と条件のもとでの扱い。Gitには外部原本・外部由来の辞書ダンプを含めない。

|配布元・対象資料|商用|加工|REST・MCP|Git再配布の扱い|条件と加工範囲|
|---|---|---|---|---|---|
|Monarch Initiative [MONDO](https://mondo.monarchinitiative.org/pages/download/) 2026-12-01|可|可|可|帰属表示で可・原本除外|[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。疾患名・厳密な同義語・階層・IDのみ|
|DBCLS [NANDO](https://nanbyodata.jp/) 2026-12-18|可|可|可|帰属表示で可・原本除外|[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。和英名・読み・階層・対応ID・告示番号。小児区分から指定難病を推測しない|
|[厚生労働省 指定難病病名一覧表](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000084783.html) 令和8年4月時点|可|可|可|出典・加工表示で可・原本除外|[公共データ利用規約第1.0版の適用範囲](https://www.mhlw.go.jp/chosakuken/index.html)。Biomedical Hydrogen Evidence が番号、病名、助成開始月を抽出して照合。第三者資料は除外|
|Disease Ontology [SYMP](https://github.com/DiseaseOntology/SymptomOntology) 2026-07-30|可|可|可|可・原本除外|[CC0](https://creativecommons.org/publicdomain/zero/1.0/)。症状・同義語・階層・廃止と置換の情報|
|Wikidata contributors [構造化データ](https://www.wikidata.org/wiki/Wikidata:Licensing) 2026-12-20|可|可|可|可・原本除外|[CC0](https://creativecommons.org/publicdomain/zero/1.0/)。照合済み5項目のラベルと別名候補。記事や画像は対象外|
|U.S. National Library of Medicine [MeSH 2027](https://www.nlm.nih.gov/databases/download/mesh.html) English Descriptors|可|可|出典・使用版・加工を表示|原本・抽出辞書とも除外|[NLM MeSH Terms](https://www.nlm.nih.gov/databases/download/terms_and_conditions_mesh.html)。解剖・徴候症状の英語名・UI・階層を抽出。翻訳製品と説明文は除外。独自訳はNLMの公式訳ではなく、NLMの推奨を意味しない|
|Biomedical Hydrogen Evidence [自作辞書](config/terminology/everyday.json) 2026.12.20.1|可|可|可|自作部分を収録|本プロジェクトの独自表現・語の組み合わせ規則。外部ID参照は出典を維持|

APIの attribution と /sources の出典表示は利用先でも維持する。外部データには各資料の利用条件が適用される。傷病名マスター、MEDIS、WHO ICTRPは用語取込に使用しない。
