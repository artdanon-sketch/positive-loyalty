import {
  SURVEY_BUTTONS,
  SURVEY_WORDS,
  surveyGiftLaterText,
  surveyGiftsOverText,
  surveyInviteText,
  surveyQuestionText,
  surveyText,
  surveyThanksText,
} from '@positive/contracts'

import type { ChatSlot } from '../surveys/survey-chats.service'
import type { SurveyStep } from '../surveys/survey-step'
import type { SurveyVoice } from '../surveys/survey-voice'
import type { BotButton, BotMessage } from './telegram-api'

/**
 * Опрос словами и кнопками Telegram. docs/02, раздел 5.22. Чистые функции.
 *
 * ДАННЫЕ КНОПКИ — `sv:<опрос>:<вопрос>:<действие>`, у пробы `svt:`. Номер вопроса в кнопке
 * отличает старое нажатие от текущего. Гостя в кнопке нет: его узнаём по нажавшему.
 */

export type SurveyAction =
  /** Вариант — это и есть ответ. */
  | 'o'
  /** Оценка. */
  | 'r'
  /** Отметить вариант. */
  | 'm'
  /** Снять отметку. */
  | 'u'
  /** «Готово»: отмеченное — ответ. */
  | 'd'
  /** «Свой ответ». */
  | 'w'
  /** «Не хочу отвечать». */
  | 'n'
  /** Отвечать без подарка. */
  | 'g'
  /** «Не сейчас». */
  | 'l'
  /** Больше не присылать опросы. */
  | 'x'
  /** Снова присылать. */
  | 'y'

export interface SurveyButtonData {
  readonly slot: ChatSlot
  readonly surveyId: string
  readonly position: number
  readonly action: SurveyAction
  /** Номер варианта или оценка. */
  readonly value: number
}

const DATA = /^(svt?):([0-9a-f-]{36}):(\d):([ormudwnglxy])(\d{0,3})$/

export const readSurveyButton = (data: string): SurveyButtonData | null => {
  const match = DATA.exec(data)
  if (match === null) {
    return null
  }
  const [, prefix, surveyId = '', position, action, value] = match
  return {
    slot: prefix === 'svt' ? 'TEST' : 'LIVE',
    surveyId,
    position: Number(position),
    action: action as SurveyAction,
    value: Number(value),
  }
}

export interface SurveyScreen {
  readonly surveyId: string
  readonly slot: ChatSlot
  readonly step: SurveyStep
  readonly voice: SurveyVoice
  readonly marks: readonly number[]
  /** Гость знает, что подарка не будет, и отвечает так. */
  readonly withoutGift: boolean
  /** Адрес карты; null — открыть её отсюда нельзя. */
  readonly card: string | null
}

/** Задаём ли гостю вопрос: «подарки закончились» — пока он не согласился отвечать без них. */
export const asksQuestion = (step: SurveyStep, withoutGift: boolean): boolean =>
  step.question !== null && (step.outcome !== 'GIFTS_OVER' || (withoutGift && step.canGoOn))

export const surveyMessage = (screen: SurveyScreen): BotMessage => {
  const message = body(screen)
  return screen.slot === 'TEST'
    ? { ...message, text: `${message.text}\n\n${SURVEY_WORDS[screen.voice.locale].test}` }
    : message
}

const body = (screen: SurveyScreen): BotMessage => {
  const { step, voice, card } = screen
  const { locale, venue, limit } = voice
  const words = SURVEY_WORDS[locale]
  const labels = SURVEY_BUTTONS[locale]
  const button = buttons(screen)

  if (asksQuestion(step, screen.withoutGift)) {
    return question(screen)
  }

  switch (step.outcome) {
    case 'DONE': {
      const waiting = step.gift?.state === 'PENDING' || step.gift?.state === 'ISSUING'
      return {
        text: waiting
          ? surveyGiftLaterText(venue, locale)
          : surveyThanksText(
              { venue, gift: step.gift?.state === 'ISSUED' ? voice.gift : null },
              locale,
            ),
        keyboard: card === null ? [] : [[{ text: labels.card, url: card }]],
      }
    }
    case 'GIFTS_OVER':
      return {
        text: surveyGiftsOverText(
          { venue, limit: limit ?? 0, questions: step.total, canGoOn: step.canGoOn },
          locale,
        ),
        bold: [{ offset: 0, length: venue.length }],
        keyboard: step.canGoOn ? [[button(labels.goOn, 'g')], [button(labels.later, 'l')]] : [],
      }
    case 'DECLINED':
      return { text: words.declined, keyboard: [[button(labels.mute, 'x')]] }
    default:
      return { text: words.closed }
  }
}

/** «Не сейчас»: вопрос остаётся за гостем. */
export const postponedMessage = (screen: SurveyScreen): BotMessage => ({
  text: SURVEY_WORDS[screen.voice.locale].postponed,
  keyboard: [[buttons(screen)(SURVEY_BUTTONS[screen.voice.locale].goOn, 'g')]],
})

export const mutedMessage = (screen: SurveyScreen, muted: boolean): BotMessage => {
  const { locale } = screen.voice
  return muted
    ? {
        text: SURVEY_WORDS[locale].muted,
        keyboard: [[buttons(screen)(SURVEY_BUTTONS[locale].unmute, 'y')]],
      }
    : { text: SURVEY_WORDS[locale].unmuted }
}

const buttons =
  ({ slot, surveyId, step }: SurveyScreen) =>
  (text: string, action: SurveyAction, value?: number): BotButton => ({
    text,
    data: `${slot === 'TEST' ? 'svt' : 'sv'}:${surveyId}:${String(step.question?.position ?? 0)}:${action}${value === undefined ? '' : String(value)}`,
  })

const question = (screen: SurveyScreen): BotMessage => {
  const { step, voice } = screen
  const { locale, venue } = voice
  if (step.question === null) {
    return { text: SURVEY_WORDS[locale].closed }
  }
  const { position, kind, texts } = step.question
  const text = surveyText(texts, locale, step.sourceLocale)

  const promised = step.gift?.promised === true && !screen.withoutGift
  const invite =
    position === 0
      ? `${surveyInviteText({ venue, questions: step.total, gift: promised ? voice.gift : null }, locale)}\n\n`
      : ''
  const asked = surveyQuestionText({ text, kind, position, total: step.total }, locale)

  return {
    text: invite + asked,
    bold: [
      ...(invite === '' ? [] : [{ offset: 0, length: venue.length }]),
      { offset: invite.length + asked.indexOf('\n') + 1, length: text.length },
    ],
    keyboard: keyboard(screen, step.question),
  }
}

const keyboard = (
  screen: SurveyScreen,
  asked: NonNullable<SurveyStep['question']>,
): BotButton[][] => {
  const { step, voice, marks } = screen
  const labels = SURVEY_BUTTONS[voice.locale]
  const button = buttons(screen)
  const name = (option: (typeof asked.options)[number]): string =>
    surveyText(option.texts, voice.locale, step.sourceLocale)

  const own = asked.allowOwn ? [[button(labels.own, 'w')]] : []
  const decline = asked.position === 0 ? [[button(labels.decline, 'n')]] : []

  switch (asked.kind) {
    case 'RATING':
      return [[1, 2, 3, 4, 5].map((value) => button(String(value), 'r', value)), ...decline]
    case 'SINGLE':
      return [
        ...asked.options.map((option) => [button(name(option), 'o', option.id)]),
        ...own,
        ...decline,
      ]
    case 'MULTI':
      return [
        ...asked.options.map((option) => [
          marks.includes(option.id)
            ? button(`✓ ${name(option)}`, 'u', option.id)
            : button(name(option), 'm', option.id),
        ]),
        ...own,
        [button(labels.done, 'd')],
        ...decline,
      ]
  }
}
