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

/** Вопрос с номером и подсказкой, как отвечать. `position` — с нуля. */
export const surveyQuestionText = (
  question: {
    readonly text: string
    readonly kind: 'SINGLE' | 'MULTI' | 'RATING'
    readonly position: number
    readonly total: number
  },
  locale: SurveyLocale,
): string => {
  const { text, kind, position, total } = question
  const hint = kind === 'MULTI' ? ` ${MANY[locale]}` : kind === 'RATING' ? ` ${SCALE[locale]}` : ''
  return `${OF[locale](position + 1, total)}\n${text}${hint}`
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

/** Подписи кнопок под вопросом и под «спасибо». */
export const SURVEY_BUTTONS: Readonly<
  Record<SurveyLocale, { readonly own: string; readonly done: string; readonly card: string }>
> = {
  ru: { own: 'Свой ответ', done: 'Готово', card: 'Открыть карту' },
  en: { own: 'My own answer', done: 'Done', card: 'Open my card' },
  th: { own: 'คำตอบอื่น', done: 'เสร็จแล้ว', card: 'เปิดบัตรของฉัน' },
}
