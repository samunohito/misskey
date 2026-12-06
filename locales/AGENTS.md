# locales

翻訳 YAML を手で編集するのは `ja-JP.yml` だけ (ルートの AGENTS.md を参照)。ここでは `ja-JP.yml` を変えるときの注意を挙げる。

- `ja-JP.yml` を変えたら `pnpm --filter i18n build` を実行し (`generate` だけでは frontend の型検査から新しいキーが見えない)、`packages/i18n/src/autogen/locale.ts` に出た差分も commit に含める。CI は生成物との差を検査しないので、含め忘れても通ってしまう。
- 既存キーの `{name}` などのプレースホルダ名を変えたり消したりしない。引数が変わるなら新しいキーを足す。他言語の訳は古い名前のまま残り、訳し直されるまでその言語では表示が壊れる。CI では検出されない。
- キーの改名と削除は、新キーの追加 → 訳を待つ → 旧キーを別の変更で削除、の順で行う。手順は `locales/README.md` にある。
