import type { AdminSurvey, SurveyGiftWords } from '@positive/contracts'

import { fill } from '../../shared/format/fill'
import { formatPoints } from '../../shared/format/format'
import type { Locale, TranslationKey } from '../../shared/i18n'

/** Слова раздела «Опросы»: состояние, даты, подарок. */

type T = (key: TranslationKey) => string
type TP = (base: string, count: number) => string

/** «2 января» — и час, если он важен: «28 декабря, 11:00». */
export const surveyDay = (iso: string, locale: Locale, withTime = false): string =>
  new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(new Date(iso))

export const surveyState = (
  survey: Pick<AdminSurvey, 'status' | 'startsAt' | 'endsAt' | 'closedAt'>,
  t: T,
  locale: Locale,
): { readonly tone: 'good' | 'neutral' | 'muted'; readonly text: string } => {
  const day = (iso: string | null, withTime = false): string =>
    iso === null ? '' : surveyDay(iso, locale, withTime)

  switch (survey.status) {
    case 'DRAFT':
      return { tone: 'neutral', text: t('surveys.state.draft') }
    case 'SCHEDULED':
      return {
        tone: 'neutral',
        text: fill(t('surveys.state.scheduled'), { when: day(survey.startsAt, true) }),
      }
    case 'RUNNING':
      return {
        tone: 'good',
        text: fill(t('surveys.state.running'), { when: day(survey.endsAt) }),
      }
    case 'STOPPED':
      return {
        tone: 'muted',
        text: fill(t('surveys.state.stopped'), { when: day(survey.closedAt) }),
      }
    case 'FINISHED':
      return {
        tone: 'muted',
        text: fill(t('surveys.state.finished'), { when: day(survey.closedAt ?? survey.endsAt) }),
      }
  }
}

/** «50 баллов», «Морс в подарок», «Без подарка». */
export const giftName = (gift: SurveyGiftWords | null, t: T, tp: TP): string =>
  gift === null
    ? t('surveys.gift.none')
    : gift.kind === 'POINTS'
      ? fill(tp('surveys.points', gift.amount / 100), { n: formatPoints(gift.amount) })
      : gift.title

export const surveyGift = ({
  gift,
  giftTitle,
}: Pick<AdminSurvey, 'gift' | 'giftTitle'>): SurveyGiftWords | null =>
  gift === null
    ? null
    : gift.kind === 'POINTS'
      ? { kind: 'POINTS', amount: gift.amount }
      : { kind: 'CERTIFICATE', title: giftTitle ?? '—' }

export const percentOf = (part: number, whole: number): number =>
  whole === 0 ? 0 : Math.min(100, Math.round((part / whole) * 100))
