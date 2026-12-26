import { describe, expect, it } from 'vitest'

import en from './locales/en.json'
import ru from './locales/ru.json'
import th from './locales/th.json'

/** Здесь «POSitive» — касса. Новый текст про кассу — допишите ключ; про лояльность — BonusOK. */
const ABOUT_TILL = new Set([
  'settings.hub.integration.about',
  'posRedeem.notice',
  'reports.staff.system',
  'settings.alongsidePos.label',
  'settings.alongsidePos.hint',
  'integration.hint',
  'integration.none',
  'integration.connect.done',
  'security.action.PARTNER_SAVED',
  'pos.posCounts.title',
  'pos.posCounts.hint',
  'special.hint.dish',
])

/** Владелец 25.12.2026: программа лояльности называется BonusOK, «POSitive» — это касса. */
describe('Имя программы в бэк-офисе', () => {
  it.each(Object.entries({ ru, en, th }))('%s: BonusOK, старого имени нет', (_locale, texts) => {
    expect(texts['app.brand']).toBe('BonusOK')

    const old = Object.entries(texts).filter(
      ([key, text]) =>
        /(positive|позитив)\s+(loyalty|лоялти)/i.test(text) ||
        (/positive|позитив/i.test(text) && !ABOUT_TILL.has(key)),
    )
    expect(old).toEqual([])
  })
})
