# **DO NOT edit locale files** except `ja-JP.yml`.

When you add text to the ja-JP file (of misskey-dev/misskey), it will automatically be applied to other language files.
Translations added in ja-JP file should contain the original Japanese strings.

Please see [Contribution guide](../CONTRIBUTING.md) for more information.

## Do not change the placeholders of an existing key

If a string needs different placeholders such as `{name}`, add a new key instead of editing the existing one (see below).

Other language files keep the old text until it is translated again on Crowdin, so they keep the old placeholders. Placeholders are filled in by name (`packages/frontend-shared/js/i18n.ts`), so in those languages a renamed placeholder is shown as `undefined` or as a raw `{name}`, a removed one is shown as a raw `{name}`, and `<I18n>` throws an error because the slot for the old name does not exist. If a string without placeholders gets one, `i18n.tsx.<key>()` throws an error in production builds. CI does not catch any of these.

## Renaming a key or changing its placeholders

1. Add the new key to `ja-JP.yml` and move all references to it. Keep the old key.
2. Wait until the new key is translated on Crowdin.
3. Remove the old key in a separate change.

Removing a key from `ja-JP.yml` also removes it from every other language file at the next Crowdin sync. If the old key is removed together with the rename, its translations are gone and the new key falls back to English or Japanese text until it is translated again.
