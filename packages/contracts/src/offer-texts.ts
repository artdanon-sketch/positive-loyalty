import type { OfferI18n } from './offer.js'
import type { GiftValue, OfferLimits, OfferReward } from './offer-rules.js'
import { specialOfferTexts, specialReward } from './special-offer.js'

/**
 * Тексты акции из конструктора. Та же задача, что у партнёрской акции
 * (partnerships/term-texts.ts): гость видит их в кошельке, кассир — при
 * погашении, владелец — в списке акций.
 *
 * ЖИВЁТ В КОНТРАКТАХ. Ту же функцию зовёт живое превью конструктора в бэк-офисе:
 * превью, собранное своими словами, однажды разошлось бы с кошельком гостя.
 *
 * НАЗВАНИЕ — СЛОВАМИ ВЛАДЕЛЬЦА И НЕ ПЕРЕВОДИТСЯ. «Вернём 200 ฿» написал человек;
 * перевод таких строк появится вместе с переводчиком (docs/07, раздел 7).
 *
 * ШАГИ — ДЛЯ ГОСТЯ У СТОЙКИ: что показать, что это даёт, сколько живёт. Условие,
 * за которое код выдали, в шаги промокода не входит: гость, увидевший под кодом
 * «за чек от 800 ฿», решит, что тратить 800 ฿ надо ещё раз.
 */

type Lang = 'ru' | 'en'

const NUMBER_LOCALE: Readonly<Record<Lang, string>> = { ru: 'ru-RU', en: 'en-US' }

const baht = (minor: number, lang: Lang): string =>
  `${new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 2 }).format(minor / 100)} ฿`

/** «1 день, 3 дня, 14 дней, 21 день». */
const daysRu = (count: number): string => {
  const tens = count % 100
  const units = count % 10

  if (units === 1 && tens !== 11) {
    return `${String(count)} день`
  }

  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) {
    return `${String(count)} дня`
  }

  return `${String(count)} дней`
}

const giftLine = (gift: GiftValue, lang: Lang): string => {
  switch (gift.kind) {
    case 'FREE_ITEM':
      return lang === 'ru' ? `${gift.itemName} в подарок` : `${gift.itemName} as a gift`
    case 'FIXED_OFF':
      return lang === 'ru' ? `Скидка ${baht(gift.amount, lang)}` : `${baht(gift.amount, lang)} off`
    case 'PERCENT_OFF': {
      const percent = String(gift.percent)

      if (gift.maxDiscount === null) {
        return lang === 'ru' ? `Скидка ${percent}%` : `${percent}% off`
      }

      return lang === 'ru'
        ? `Скидка ${percent}%, но не больше ${baht(gift.maxDiscount, lang)}`
        : `${percent}% off, up to ${baht(gift.maxDiscount, lang)}`
    }
  }
}

/**
 * Первый шаг любого кода: «покажите на кассе». Одна строка на всех, кто пишет
 * шаги в акцию (конструктор, «Подарить», сертификаты, партнёрства), — по ней
 * кошелёк узнаёт шаг и меняет его, если касса код не гасит.
 */
export const SHOW_CODE_AT_TILL: Readonly<Record<Lang, string>> = {
  ru: 'Покажите код на кассе',
  en: 'Show the code at the till',
}

/** Шаги кода, у которого других шагов нет: «Подарить», сертификат из шаблона. */
export const SHOW_CODE_HOW_TO: Readonly<Record<Lang, readonly string[]>> = {
  ru: [SHOW_CODE_AT_TILL.ru],
  en: [SHOW_CODE_AT_TILL.en],
}

const AT_TILL: ReadonlySet<string> = new Set(Object.values(SHOW_CODE_AT_TILL))

/**
 * Касса POSitive промокоды лояльности не гасит (круг 2 проверки, находка Б1): код
 * гасят в бэк-офисе лояльности, «Касса → Погасить промокод». Гостю, который
 * покажет код кассиру POSitive, ответят «Такого купона нет».
 */
export const SHOW_CODE_TO_MANAGER: Readonly<Record<Lang, string>> = {
  ru: 'Покажите код администратору заведения — касса этот код не гасит',
  en: 'Show the code to the venue manager — the till does not redeem it',
}

/**
 * Шаги кода в кошельке гостя. Шаги лежат в акции с момента её создания, а касса
 * может подключиться позже, поэтому «где показать» решается при чтении, а не
 * при записи. Касса код не гасит — НАШ шаг «на кассе» меняется на «администратору».
 *
 * ТОЛЬКО ЗАМЕНА, БЕЗ ДОПИСЫВАНИЯ (ревью круга 2, О2). Шагов «на кассе» своими
 * словами — у промокодов, выданных самой кассой POSitive («Назовите код на кассе»),
 * — функция не трогает: эти коды касса гасит сама, и «касса не гасит» над ними
 * было бы неправдой. Нашего шага в списке нет — список как есть.
 */
export const voucherSteps = (
  steps: readonly string[],
  locale: string,
  tillRedeems: boolean,
): string[] => {
  if (tillRedeems) {
    return [...steps]
  }

  const manager = SHOW_CODE_TO_MANAGER[locale === 'ru' ? 'ru' : 'en']

  return steps.map((step) => (AT_TILL.has(step) ? manager : step))
}

const steps = (reward: OfferReward, limits: OfferLimits, lang: Lang): string[] => {
  if (reward.kind === 'GIFT_CODE') {
    return [
      SHOW_CODE_AT_TILL[lang],
      giftLine(reward.gift, lang),
      lang === 'ru'
        ? `Действует ${daysRu(reward.validityDays)} с выдачи`
        : `Valid for ${String(reward.validityDays)} day${reward.validityDays === 1 ? '' : 's'}`,
    ]
  }

  const minCheck = limits.minCheck ?? null

  return [
    lang === 'ru'
      ? `Кэшбэк ${String(reward.percent)}% баллами — начисляется к чеку сам`
      : `${String(reward.percent)}% cashback in points — added to the receipt automatically`,
    ...(minCheck === null
      ? []
      : [
          lang === 'ru'
            ? `При чеке от ${baht(minCheck, lang)}`
            : `With a check of ${baht(minCheck, lang)} or more`,
        ]),
  ]
}

export const engineOfferTexts = (input: {
  readonly title: string
  readonly reward: OfferReward
  readonly limits: OfferLimits
}): OfferI18n => {
  const special = specialReward(input.reward)

  return special === null
    ? {
        title: { ru: input.title, en: input.title },
        howTo: {
          ru: steps(input.reward, input.limits, 'ru'),
          en: steps(input.reward, input.limits, 'en'),
        },
      }
    : specialOfferTexts(input.title, special)
}
