import type { SurveyLocale } from './survey.js'

/**
 * Что читает гость вокруг вопросов: приглашение, номер вопроса, спасибо. docs/02, раздел 5.22.
 *
 * ОДНИ СЛОВА ДЛЯ БЭК-ОФИСА И ДЛЯ КАНАЛОВ: владелец до запуска видит ровно то, что придёт.
 * «Спасибо, баллы у вас» показываем только после выдачи — до неё это обещание, а не факт.
 */

/** Подарок словами: баллы — в минорных единицах (100 = один балл = ฿1), сертификат — названием. */
export type SurveyGiftWords =
  | { readonly kind: 'POINTS'; readonly amount: number }
  | { readonly kind: 'CERTIFICATE'; readonly title: string }

const FORMATS: Readonly<Record<SurveyLocale, Intl.NumberFormat>> = {
  ru: new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }),
  th: new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }),
}

const russian = new Intl.PluralRules('ru')

/** «1 балл», «3 балла», «50 баллов», «1,5 балла». */
const ru = (count: number, one: string, few: string, many: string): string => {
  const form = russian.select(count)
  return `${FORMATS.ru.format(count)} ${form === 'one' ? one : form === 'many' ? many : few}`
}

export const surveyPoints = (amount: number, locale: SurveyLocale): string => {
  const points = amount / 100
  switch (locale) {
    case 'ru':
      return ru(points, 'балл', 'балла', 'баллов')
    case 'en':
      return `${FORMATS.en.format(points)} ${points === 1 ? 'point' : 'points'}`
    case 'th':
      return `${FORMATS.th.format(points)} คะแนน`
  }
}

/** Первые строки первого сообщения: от кого, сколько вопросов и что за это. */
export const surveyInviteText = (
  invite: {
    readonly venue: string
    readonly questions: number
    readonly gift: SurveyGiftWords | null
  },
  locale: SurveyLocale,
): string => {
  const { venue, questions, gift } = invite
  const words: Record<SurveyLocale, () => string> = {
    ru: () => {
      const ask = `Ответьте на ${ru(questions, 'вопрос', 'вопроса', 'вопросов')}`
      if (gift === null) return `${ask}, это быстро.`
      return gift.kind === 'POINTS'
        ? `${ask} и получите ${surveyPoints(gift.amount, 'ru')}. Это ฿${FORMATS.ru.format(gift.amount / 100)} скидки.`
        : `${ask} и получите подарок: ${gift.title}.`
    },
    en: () => {
      const ask = `Answer ${String(questions)} ${questions === 1 ? 'question' : 'questions'}`
      if (gift === null) return `${ask}, it’s quick.`
      return gift.kind === 'POINTS'
        ? `${ask} and get ${surveyPoints(gift.amount, 'en')}. That’s ฿${FORMATS.en.format(gift.amount / 100)} off.`
        : `${ask} and get a gift: ${gift.title}.`
    },
    th: () => {
      const ask = `ตอบ ${String(questions)} คำถาม`
      if (gift === null) return `${ask} ใช้เวลาไม่นาน`
      return gift.kind === 'POINTS'
        ? `${ask} รับ ${surveyPoints(gift.amount, 'th')} ใช้เป็นส่วนลดได้ ฿${FORMATS.th.format(gift.amount / 100)}`
        : `${ask} รับของขวัญ: ${gift.title}`
    },
  }
  return `${venue}\n${words[locale]()}`
}

const OF: Readonly<Record<SurveyLocale, (position: number, total: number) => string>> = {
  ru: (position, total) => `Вопрос ${String(position)} из ${String(total)}`,
  en: (position, total) => `Question ${String(position)} of ${String(total)}`,
  th: (position, total) => `คำถามที่ ${String(position)} จาก ${String(total)}`,
}

const MANY: Readonly<Record<SurveyLocale, string>> = {
  ru: 'Можно выбрать несколько.',
  en: 'You can choose several.',
  th: 'เลือกได้หลายข้อ',
}

const SCALE: Readonly<Record<SurveyLocale, string>> = {
  ru: '1 — плохо, 5 — отлично.',
  en: '1 is poor, 5 is excellent.',
  th: '1 = แย่, 5 = ดีมาก',
}

interface AskedQuestion {
  readonly kind: 'SINGLE' | 'MULTI' | 'RATING'
  /** С нуля. */
  readonly position: number
  readonly total: number
}

/** «Вопрос 2 из 3». */
export const surveyNumberText = (
  { position, total }: Pick<AskedQuestion, 'position' | 'total'>,
  locale: SurveyLocale,
): string => OF[locale](position + 1, total)

/** Как отвечать; пусто — подсказка не нужна. */
export const surveyHintText = (kind: AskedQuestion['kind'], locale: SurveyLocale): string =>
  kind === 'MULTI' ? MANY[locale] : kind === 'RATING' ? SCALE[locale] : ''

/** Вопрос с номером и подсказкой, как отвечать. */
export const surveyQuestionText = (
  question: AskedQuestion & { readonly text: string },
  locale: SurveyLocale,
): string => {
  const hint = surveyHintText(question.kind, locale)
  return `${surveyNumberText(question, locale)}\n${question.text}${hint === '' ? '' : ` ${hint}`}`
}

/** Карточка опроса на главной приложения: сколько это займёт и что гость получит. */
export const surveyCardText = (
  card: {
    readonly position: number
    readonly total: number
    readonly gift: SurveyGiftWords | null
  },
  locale: SurveyLocale,
): { readonly note: string; readonly action: string } => {
  const { position, total, gift } = card
  const points = gift?.kind === 'POINTS' ? surveyPoints(gift.amount, locale) : null
  const words = {
    ru: {
      note: `${ru(total, 'вопрос', 'вопроса', 'вопросов')}, меньше минуты`,
      points: `Ответить и получить ${points ?? ''}`,
      gift: 'Ответить и получить подарок',
      plain: 'Ответить',
    },
    en: {
      note: `${String(total)} ${total === 1 ? 'question' : 'questions'}, less than a minute`,
      points: `Answer and get ${points ?? ''}`,
      gift: 'Answer and get a gift',
      plain: 'Answer',
    },
    th: {
      note: `${String(total)} คำถาม ใช้เวลาไม่ถึงนาที`,
      points: `ตอบและรับ ${points ?? ''}`,
      gift: 'ตอบและรับของขวัญ',
      plain: 'ตอบ',
    },
  }[locale]

  return {
    note: position === 0 ? words.note : surveyNumberText({ position, total }, locale),
    action: gift === null ? words.plain : points === null ? words.gift : words.points,
  }
}

/** Сколько баллов стало после подарка. */
export const surveyBalanceText = (amount: number, locale: SurveyLocale): string => {
  const off = `฿${FORMATS[locale].format(amount / 100)}`
  return {
    ru: `Теперь у вас ${surveyPoints(amount, 'ru')}, это ${off} скидки.`,
    en: `You now have ${surveyPoints(amount, 'en')}, that’s ${off} off.`,
    th: `ตอนนี้คุณมี ${surveyPoints(amount, 'th')} ใช้เป็นส่วนลดได้ ${off}`,
  }[locale]
}

/** После последнего ответа, когда подарок уже выдан (или его не было). */
export const surveyThanksText = (
  thanks: { readonly venue: string; readonly gift: SurveyGiftWords | null },
  locale: SurveyLocale,
): string => {
  const { venue, gift } = thanks
  const words: Record<SurveyLocale, readonly [string, string, string]> = {
    ru: [
      'Спасибо за ответ 💛',
      gift?.kind === 'POINTS'
        ? `Вам ${surveyPoints(gift.amount, 'ru')} в ${venue}. Они уже на карте.`
        : '',
      gift?.kind === 'CERTIFICATE' ? `Вам подарок от ${venue}: ${gift.title}. Он на карте.` : '',
    ],
    en: [
      'Thank you for your answer 💛',
      gift?.kind === 'POINTS'
        ? `You have ${surveyPoints(gift.amount, 'en')} at ${venue}. They are on your card.`
        : '',
      gift?.kind === 'CERTIFICATE'
        ? `A gift from ${venue}: ${gift.title}. It is on your card.`
        : '',
    ],
    th: [
      'ขอบคุณสำหรับคำตอบ 💛',
      gift?.kind === 'POINTS'
        ? `คุณได้รับ ${surveyPoints(gift.amount, 'th')} ที่ ${venue} อยู่ในบัตรของคุณแล้ว`
        : '',
      gift?.kind === 'CERTIFICATE' ? `ของขวัญจาก ${venue}: ${gift.title} อยู่ในบัตรของคุณแล้ว` : '',
    ],
  }
  return words[locale].filter((line) => line !== '').join('\n')
}

/** Последний ответ записан, а подарок ещё выдаётся: обещаем, но не говорим «уже у вас». */
export const surveyGiftLaterText = (venue: string, locale: SurveyLocale): string =>
  ({
    ru: `Спасибо за ответ 💛\nПодарок от ${venue} придёт чуть позже. Мы напишем, когда он будет на карте.`,
    en: `Thank you for your answer 💛\nYour gift from ${venue} will come a little later. We’ll write when it is on your card.`,
    th: `ขอบคุณสำหรับคำตอบ 💛\nของขวัญจาก ${venue} จะมาถึงในอีกสักครู่ เราจะแจ้งเมื่ออยู่ในบัตรของคุณแล้ว`,
  })[locale]

/** Тот самый подарок, который выдался позже ответа. */
export const surveyGiftCameText = (
  { venue, gift }: { readonly venue: string; readonly gift: SurveyGiftWords },
  locale: SurveyLocale,
): string => {
  const what = gift.kind === 'POINTS' ? surveyPoints(gift.amount, locale) : gift.title
  return {
    ru: `${venue}\nПодарок за ваш ответ на опрос: ${what}. Он уже на карте.`,
    en: `${venue}\nYour gift for answering the survey: ${what}. It is on your card.`,
    th: `${venue}\nของขวัญสำหรับการตอบแบบสอบถาม: ${what} อยู่ในบัตรของคุณแล้ว`,
  }[locale]
}

/** Подарки разобрали. `canGoOn` — владелец решил спрашивать и без подарка. */
export const surveyGiftsOverText = (
  over: {
    readonly venue: string
    readonly limit: number
    readonly questions: number
    readonly canGoOn: boolean
  },
  locale: SurveyLocale,
): string => {
  const { venue, limit, questions, canGoOn } = over
  const words = {
    ru: [
      limit === 1
        ? 'Подарок за этот опрос уже получил другой гость.'
        : `Подарки за этот опрос закончились, их получили первые ${ru(limit, 'гость', 'гостя', 'гостей')}.`,
      `Можно ответить и без подарка: ${ru(questions, 'вопрос', 'вопроса', 'вопросов')}, меньше минуты.`,
    ],
    en: [
      limit === 1
        ? 'The gift for this survey has already gone to another guest.'
        : `The gifts for this survey have run out: the first ${FORMATS.en.format(limit)} guests got them.`,
      `You can still answer without a gift: ${String(questions)} ${questions === 1 ? 'question' : 'questions'}, less than a minute.`,
    ],
    th: [
      `ของขวัญสำหรับแบบสอบถามนี้หมดแล้ว (ผู้ตอบ ${FORMATS.th.format(limit)} ท่านแรกได้รับไปแล้ว)`,
      `คุณยังตอบได้โดยไม่มีของขวัญ: ${String(questions)} คำถาม ใช้เวลาไม่ถึงนาที`,
    ],
  }[locale]
  return `${venue}\n${words.slice(0, canGoOn ? 2 : 1).join('\n\n')}`
}

/** Подписи кнопок под вопросом и под «спасибо». */
export const SURVEY_BUTTONS: Readonly<
  Record<
    SurveyLocale,
    {
      readonly own: string
      readonly done: string
      readonly next: string
      readonly close: string
      readonly card: string
      readonly decline: string
      readonly goOn: string
      readonly later: string
      readonly mute: string
      readonly unmute: string
    }
  >
> = {
  ru: {
    own: 'Свой ответ',
    done: 'Готово',
    next: 'Дальше',
    close: 'Закрыть, отвечу потом',
    card: 'Открыть карту',
    decline: 'Не хочу отвечать',
    goOn: 'Ответить',
    later: 'Не сейчас',
    mute: 'Больше не присылать опросы',
    unmute: 'Снова присылать опросы',
  },
  en: {
    own: 'My own answer',
    done: 'Done',
    next: 'Next',
    close: 'Close, I’ll answer later',
    card: 'Open my card',
    decline: 'I don’t want to answer',
    goOn: 'Answer',
    later: 'Not now',
    mute: 'Don’t send me surveys',
    unmute: 'Send me surveys again',
  },
  th: {
    own: 'คำตอบอื่น',
    done: 'เสร็จแล้ว',
    next: 'ถัดไป',
    close: 'ปิดก่อน ไว้ตอบทีหลัง',
    card: 'เปิดบัตรของฉัน',
    decline: 'ไม่ต้องการตอบ',
    goOn: 'ตอบ',
    later: 'ไว้ทีหลัง',
    mute: 'ไม่ต้องส่งแบบสอบถามอีก',
    unmute: 'ส่งแบบสอบถามอีกครั้ง',
  },
}

/** Короткие слова вокруг опроса — одни для Telegram и приложения. */
export const SURVEY_WORDS: Readonly<
  Record<
    SurveyLocale,
    {
      readonly closed: string
      readonly declined: string
      readonly muted: string
      readonly unmuted: string
      readonly postponed: string
      readonly pickOne: string
      readonly failed: string
      readonly notYours: string
      readonly writeOwn: string
      readonly ownTooLong: string
      readonly ownTextOnly: string
      readonly test: string
      readonly testNeedsCard: string
      readonly testExpired: string
    }
  >
> = {
  ru: {
    closed: 'Этот опрос уже закончился. Спасибо, что откликнулись!',
    declined: 'Хорошо, в этот раз не спрашиваем.',
    muted: 'Опросов больше не будет.',
    unmuted: 'Хорошо, снова будем присылать опросы.',
    postponed: 'Хорошо. Ответить можно, пока опрос не закончился.',
    pickOne: 'Отметьте хотя бы один вариант',
    failed: 'Не получилось. Попробуйте ещё раз чуть позже.',
    notYours: 'Этот опрос пришёл другому гостю',
    writeOwn: 'Напишите ответ одним сообщением',
    ownTooLong: 'Ответ слишком длинный: до 500 знаков. Напишите короче, ответом на это сообщение.',
    ownTextOnly: 'Нужен ответ словами. Напишите его ответом на это сообщение.',
    test: 'Проба: в итоги не попадёт, подарка не будет',
    testNeedsCard:
      'Чтобы увидеть пробу, сначала откройте свою карту гостя, а потом нажмите ссылку ещё раз.',
    testExpired: 'Ссылка на пробу устарела. Нажмите «Отправить себе на пробу» ещё раз.',
  },
  en: {
    closed: 'This survey has already ended. Thank you for responding!',
    declined: 'OK, we won’t ask this time.',
    muted: 'You won’t get surveys any more.',
    unmuted: 'OK, we’ll send you surveys again.',
    postponed: 'OK. You can answer until the survey ends.',
    pickOne: 'Choose at least one option',
    failed: 'That didn’t work. Please try again a little later.',
    notYours: 'This survey was sent to another guest',
    writeOwn: 'Write your answer in one message',
    ownTooLong:
      'The answer is too long: up to 500 characters. Please shorten it and reply to this message.',
    ownTextOnly: 'Please answer in words, as a reply to this message.',
    test: 'Test: not counted in the results, no gift',
    testNeedsCard: 'To see the test, open your guest card first, then tap the link again.',
    testExpired: 'The test link has expired. Tap “Send a test to myself” again.',
  },
  th: {
    closed: 'แบบสอบถามนี้สิ้นสุดแล้ว ขอบคุณที่ให้ความสนใจ',
    declined: 'ได้เลย ครั้งนี้เราจะไม่ถาม',
    muted: 'คุณจะไม่ได้รับแบบสอบถามอีก',
    unmuted: 'ได้เลย เราจะส่งแบบสอบถามให้อีกครั้ง',
    postponed: 'ได้เลย คุณตอบได้จนกว่าแบบสอบถามจะสิ้นสุด',
    pickOne: 'เลือกอย่างน้อยหนึ่งข้อ',
    failed: 'ไม่สำเร็จ กรุณาลองอีกครั้งในภายหลัง',
    notYours: 'แบบสอบถามนี้ส่งถึงลูกค้าท่านอื่น',
    writeOwn: 'พิมพ์คำตอบในข้อความเดียว',
    ownTooLong: 'คำตอบยาวเกินไป (ไม่เกิน 500 ตัวอักษร) กรุณาพิมพ์ให้สั้นลงโดยตอบกลับข้อความนี้',
    ownTextOnly: 'กรุณาตอบเป็นข้อความ โดยตอบกลับข้อความนี้',
    test: 'ทดลอง: ไม่นับในผลสรุป ไม่มีของขวัญ',
    testNeedsCard: 'หากต้องการดูตัวอย่าง เปิดบัตรลูกค้าของคุณก่อน แล้วกดลิงก์อีกครั้ง',
    testExpired: 'ลิงก์ทดลองหมดอายุแล้ว กรุณากดส่งทดลองอีกครั้ง',
  },
}
