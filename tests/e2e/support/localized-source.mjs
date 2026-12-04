import assert from 'node:assert/strict';
import vi from '../../../frontend/src/i18n/vi.js';
import en from '../../../frontend/src/i18n/en.js';

// Source probes follow stable translation keys while checking both dictionaries.
// Removing a call or either translation makes the assertion fail.
export function assertLocalized(source, key) {
  assert.ok(source.includes(`t('${key}'`) || source.includes(`t("${key}"`), `missing translation call ${key}`);
  for (const [locale, dictionary] of [['vi', vi], ['en', en]]) {
    assert.equal(typeof dictionary[key], 'string', `missing ${locale} translation ${key}`);
    assert.ok(dictionary[key].trim(), `empty ${locale} translation ${key}`);
  }
}
