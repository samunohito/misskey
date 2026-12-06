# Copilot Instructions for Misskey

AI エージェント向けの指示の正本は、リポジトリルートの `AGENTS.md` と、各ディレクトリの `AGENTS.md` (`packages/backend/`、`packages/frontend/`、`locales/`) にある。レビュー観点の正本は `docs/review/` (入口は `docs/review/README.md`)、人間向けの規約は `CONTRIBUTING.md` と `docs/contributing/` にある。

`AGENTS.md` を読まない環境でも、次の 2 つは守る。

- 翻訳 YAML を手で編集するのは `locales/ja-JP.yml` だけ。他の言語ファイルは Crowdin から同期され、手で直しても次の同期で消える。
- `develop` / `master` にマージ済みの migration (`packages/backend/migration/`) は変更しない。適用済みの環境では再実行されず、スキーマがずれる。変更が要るときは新しい migration を足す。
