import type { SpecialLang } from '@positive/contracts'

/**
 * Слова личных сообщений о баллах и подарках. docs/02, раздел 5.6.15. Чистые функции.
 *
 * ПРИЧИНУ ВЛАДЕЛЬЦА ГОСТЮ НЕ ПОКАЗЫВАЕМ: «Не начислили за визит» написано для журнала.
 */

const NUMBER: Readonly<Record<SpecialLang, string>> = { ru: 'ru-RU', en: 'en-US', th: 'en-US' }

const RU_FORMS: Readonly<Record<string, string>> = { one: 'балл', many: 'баллов' }

/** «1 балл», «35 баллов», «181,3 балла» — минорные единицы, знак отбрасываем. */
export const pointsWords = (minor: number, lang: SpecialLang): string => {
  const value = Math.abs(minor) / 100
  const number = new Intl.NumberFormat(NUMBER[lang], { maximumFractionDigits: 2 }).format(value)

  switch (lang) {
    case 'ru':
      return `${number} ${RU_FORMS[new Intl.PluralRules('ru').select(value)] ?? 'балла'}`
    case 'en':
      return `${number} ${value === 1 ? 'point' : 'points'}`
    case 'th':
      return `${number} แต้ม`
  }
}

const venueList = (names: readonly string[], lang: SpecialLang): string =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} ${{ ru: 'и', en: 'and', th: 'และ' }[lang]} ${names.at(-1) ?? ''}`

/** Сколько стало и где это действует. Минус — долг после возврата: баллов нет. */
export const balanceLine = (
  balance: number,
  venues: readonly string[],
  lang: SpecialLang,
): string => {
  const points = pointsWords(Math.max(0, balance), lang)
  const now = {
    ru: `На карте BonusOK теперь ${points}.`,
    en: `Your BonusOK balance is now ${points}.`,
    th: `ยอดใน BonusOK ตอนนี้ ${points}`,
  }[lang]

  if (venues.length < 2) {
    return now
  }

  const list = venueList(venues, lang)
  return `${now}\n${{ ru: `Действуют в ${list}.`, en: `Valid at ${list}.`, th: `ใช้ได้ที่ ${list}` }[lang]}`
}

/** Чек: одно сообщение на все его записи. Нулевые части не упоминаем. */
export const checkText = (
  sums: { readonly earned: number; readonly spent: number; readonly welcome: number },
  lang: SpecialLang,
): string => {
  const line = (minor: number, words: Readonly<Record<SpecialLang, string>>): string[] =>
    minor === 0 ? [] : [`${words[lang]}: ${pointsWords(minor, lang)}`]

  return [
    { ru: 'Спасибо за покупку!', en: 'Thank you for your purchase!', th: 'ขอบคุณที่ใช้บริการ!' }[
      lang
    ],
    ...line(sums.earned, { ru: 'Начислено', en: 'Earned', th: 'ได้รับ' }),
    ...line(sums.spent, { ru: 'Списано', en: 'Spent', th: 'ใช้ไป' }),
    ...line(sums.welcome, {
      ru: 'Приветственный подарок',
      en: 'Welcome gift',
      th: 'ของขวัญต้อนรับ',
    }),
  ].join('\n')
}

export const refundText = (
  sums: { readonly returned: number; readonly taken: number },
  lang: SpecialLang,
): string =>
  [
    { ru: 'Возврат по чеку.', en: 'Your receipt was refunded.', th: 'คืนเงินตามใบเสร็จแล้ว' }[lang],
    ...(sums.returned === 0
      ? []
      : [
          `${{ ru: 'Вернули на карту', en: 'Returned to your card', th: 'คืนเข้าบัตร' }[lang]}: ${pointsWords(sums.returned, lang)}`,
        ]),
    ...(sums.taken === 0
      ? []
      : [
          `${{ ru: 'Сняли начисленное за покупку', en: 'Taken back for this purchase', th: 'หักแต้มที่ได้จากการซื้อ' }[lang]}: ${pointsWords(sums.taken, lang)}`,
        ]),
  ].join('\n')

export type SingleKind =
  | 'ADDED'
  | 'TAKEN'
  | 'WELCOME'
  | 'BIRTHDAY'
  | 'FRIEND'
  | 'FRIEND_VOID'
  | 'FRIENDS_DIGEST'
  | 'SWAPPED'
  | 'SWAP_CANCELLED'

export const singleText = (kind: SingleKind, amount: number, lang: SpecialLang): string => {
  const p = pointsWords(amount, lang)

  const texts: Readonly<Record<SingleKind, Readonly<Record<SpecialLang, string>>>> = {
    ADDED: { ru: `Вам начислили ${p}.`, en: `You received ${p}.`, th: `คุณได้รับ ${p}` },
    TAKEN: {
      ru: `С вашей карты списали ${p}.`,
      en: `${p} were taken off your card.`,
      th: `หัก ${p} จากบัตรของคุณ`,
    },
    WELCOME: {
      ru: `Добро пожаловать! Дарим вам ${p}.`,
      en: `Welcome! Here is a gift of ${p}.`,
      th: `ยินดีต้อนรับ! รับไปเลย ${p}`,
    },
    BIRTHDAY: {
      ru: `С днём рождения! Дарим вам ${p}.`,
      en: `Happy birthday! Here is a gift of ${p}.`,
      th: `สุขสันต์วันเกิด! รับไปเลย ${p}`,
    },
    FRIEND: {
      ru: `Ваш друг пришёл по приглашению — вам начислили ${p}. Спасибо, что рассказываете о нас!`,
      en: `A friend you invited has made a first purchase — you received ${p}. Thank you for sharing!`,
      th: `เพื่อนที่คุณชวนมาใช้บริการแล้ว คุณได้รับ ${p} ขอบคุณที่บอกต่อ!`,
    },
    FRIEND_VOID: {
      ru: `Покупку вашего друга отменили, поэтому бонус за приглашение снят: ${p}.`,
      en: `Your friend's purchase was cancelled, so the invitation bonus was taken back: ${p}.`,
      th: `การซื้อของเพื่อนถูกยกเลิก โบนัสการชวนจึงถูกหักคืน: ${p}`,
    },
    FRIENDS_DIGEST: {
      ru: `Покупки ваших друзей принесли вам ${p} за сутки.`,
      en: `Your friends' purchases earned you ${p} over the past day.`,
      th: `การซื้อของเพื่อนๆ ทำให้คุณได้รับ ${p} ในวันที่ผ่านมา`,
    },
    SWAPPED: {
      ru: `Вы обменяли ${p} на подарок. Приятного!`,
      en: `You exchanged ${p} for a gift. Enjoy!`,
      th: `คุณแลก ${p} เป็นของขวัญแล้ว`,
    },
    SWAP_CANCELLED: {
      ru: `Обмен на подарок отменён, баллы вернулись: ${p}.`,
      en: `The gift exchange was cancelled and your points are back: ${p}.`,
      th: `ยกเลิกการแลกของขวัญแล้ว คืนแต้มให้คุณ: ${p}`,
    },
  }

  return texts[kind][lang]
}

/** Подарок из карточки или сертификат ко дню рождения: что, до какого числа и как получить. */
export const giftText = (
  gift: {
    readonly title: string | null
    readonly until: string
    readonly birthday: boolean
    /** Касса гасит код сама; нет — его гасит администратор в бэк-офисе. */
    readonly tillRedeems: boolean
  },
  lang: SpecialLang,
): string => {
  const { until, birthday, tillRedeems } = gift
  const name =
    gift.title === null
      ? ''
      : { ru: ` «${gift.title}»`, en: ` “${gift.title}”`, th: ` “${gift.title}”` }[lang]

  const head = birthday
    ? {
        ru: `С днём рождения! Ваш подарок${name === '' ? ' ждёт вас' : `:${name}`}.`,
        en: `Happy birthday! Your gift${name === '' ? ' is waiting' : `:${name}`}.`,
        th: `สุขสันต์วันเกิด! ของขวัญของคุณ${name === '' ? 'รออยู่' : `:${name}`}`,
      }[lang]
    : {
        ru: `Вам подарок${name === '' ? '' : `:${name}`}.`,
        en: `You have a gift${name === '' ? '' : `:${name}`}.`,
        th: `คุณได้รับของขวัญ${name === '' ? '' : `:${name}`}`,
      }[lang]

  return [
    head,
    { ru: `Действует до ${until}.`, en: `Valid until ${until}.`, th: `ใช้ได้ถึง ${until}` }[lang],
    tillRedeems
      ? {
          ru: 'Откройте «Подарки» в BonusOK и покажите код на кассе.',
          en: 'Open Gifts in BonusOK and show the code at the till.',
          th: 'เปิด "ของขวัญ" ใน BonusOK แล้วแสดงโค้ดที่แคชเชียร์',
        }[lang]
      : {
          ru: 'Откройте «Подарки» в BonusOK и покажите код администратору.',
          en: 'Open Gifts in BonusOK and show the code to the manager.',
          th: 'เปิด "ของขวัญ" ใน BonusOK แล้วแสดงโค้ดให้ผู้จัดการร้าน',
        }[lang],
  ].join('\n')
}

export const OPEN_CARD: Readonly<Record<SpecialLang, string>> = {
  ru: 'Открыть карту',
  en: 'Open my card',
  th: 'เปิดบัตร',
}

/** Отметка в карточке посещений: что отметили, сколько осталось, какой подарок пришёл. */
export const visitText = (
  visit: {
    readonly marks: readonly string[]
    readonly gifts: readonly string[]
    readonly done: number
    readonly needed: number
  },
  lang: SpecialLang,
): string => {
  const { marks, gifts, done, needed } = visit
  const left = Math.max(0, needed - done)

  return [
    `${{ ru: 'Отметили на карточке', en: 'Added to your card', th: 'บันทึกลงบัตรแล้ว' }[lang]}: ${marks.join('; ')}.`,
    ...gifts.map(
      (gift) =>
        `🎁 ${{ ru: 'Карточка заполнена! Вам подарок', en: 'Your card is full! Your gift', th: 'บัตรเต็มแล้ว! ของขวัญของคุณ' }[lang]}: ${gift}.`,
    ),
    ...(gifts.length > 0
      ? [
          {
            ru: 'Покажите карту BonusOK в следующий раз. Срока у подарка нет.',
            en: 'Show your BonusOK card on your next visit. The gift does not expire.',
            th: 'แสดงบัตร BonusOK ในครั้งถัดไป ของขวัญไม่มีวันหมดอายุ',
          }[lang],
        ]
      : []),
    ...(gifts.length > 0 && done === 0
      ? []
      : [
          {
            ru: `На карточке ${done} из ${needed}, до подарка ещё ${left}.`,
            en: `You have ${done} of ${needed}, ${left} to go until your gift.`,
            th: `มีแล้ว ${done} จาก ${needed} อีก ${left} ครั้งรับของขวัญ`,
          }[lang],
        ]),
  ].join('\n')
}
