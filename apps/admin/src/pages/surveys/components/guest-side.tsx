import type { ReactElement } from 'react'
import {
  SURVEY_BUTTONS,
  surveyInviteText,
  surveyQuestionText,
  surveyText,
  surveyThanksText,
} from '@positive/contracts'
import type { SurveyFormOptions, SurveyGiftWords, SurveyLocale } from '@positive/contracts'

import { useT } from '../../../shared/i18n'
import { chosenCertificates, pointsOf } from '../draft'
import type { QuestionDraft, SurveyDraft } from '../draft'

/** Справа: что придёт гостю. Слова — те же, что уйдут в Telegram и приложение. */
export function GuestSide({
  draft,
  venues,
  question,
  locale,
}: {
  draft: SurveyDraft
  venues: SurveyFormOptions['venues']
  /** Номер открытого вопроса; null — показать начало и конец опроса. */
  question: number | null
  locale: SurveyLocale
}): ReactElement {
  const t = useT()
  const total = draft.questions.length

  const textOf = (item: QuestionDraft, position: number): string =>
    surveyQuestionText(
      {
        text:
          surveyText(item.texts, locale, draft.sourceLocale).trim() || t('surveys.question.empty'),
        kind: item.kind,
        position,
        total,
      },
      locale,
    )

  if (question !== null) {
    const item = draft.questions[question]
    return (
      <aside className="constructor__preview survey-guest">
        <section>
          <h2 className="constructor__section">{t('surveys.guest.question')}</h2>
          {item === undefined ? null : (
            <Message text={textOf(item, question)}>
              <Answers question={item} source={draft.sourceLocale} locale={locale} />
            </Message>
          )}
        </section>
        <p className="field__hint">{t('surveys.guest.hint')}</p>
      </aside>
    )
  }

  const venue = venues.find((item) => item.tenantId === draft.venueIds[0])?.brandName ?? ''
  const gift = wordsOf(draft, venues)
  const [first] = draft.questions

  return (
    <aside className="constructor__preview survey-guest">
      <section>
        <h2 className="constructor__section">{t('surveys.guest.first')}</h2>
        {first === undefined ? null : (
          <Message
            text={`${surveyInviteText({ venue, questions: total, gift }, locale)}\n\n${textOf(first, 0)}`}
          >
            <Answers question={first} source={draft.sourceLocale} locale={locale} />
          </Message>
        )}
      </section>
      <section>
        <h2 className="constructor__section">{t('surveys.guest.last')}</h2>
        <Message text={surveyThanksText({ venue, gift }, locale)}>
          <span className="special-chat__button">{SURVEY_BUTTONS[locale].card}</span>
        </Message>
      </section>
    </aside>
  )
}

const wordsOf = (
  draft: SurveyDraft,
  venues: SurveyFormOptions['venues'],
): SurveyGiftWords | null => {
  if (draft.giftKind === 'POINTS') {
    const amount = pointsOf(draft)
    return amount === null ? null : { kind: 'POINTS', amount }
  }
  const title =
    draft.giftKind === 'CERTIFICATE' ? chosenCertificates(draft, venues)[0]?.title : undefined
  return title === undefined ? null : { kind: 'CERTIFICATE', title }
}

function Message({ text, children }: { text: string; children: ReactElement }): ReactElement {
  return (
    <div className="special-chat">
      <p className="special-chat__text">{text}</p>
      {children}
    </div>
  )
}

function Answers({
  question,
  source,
  locale,
}: {
  question: QuestionDraft
  source: SurveyLocale
  locale: SurveyLocale
}): ReactElement {
  if (question.kind === 'RATING') {
    return (
      <div className="survey-guest__scale">
        {[1, 2, 3, 4, 5].map((value) => (
          <span className="special-chat__button" key={value}>
            {value}
          </span>
        ))}
      </div>
    )
  }

  const labels = [
    ...question.options
      .map((option) => surveyText(option.texts, locale, source).trim())
      .filter((label) => label !== ''),
    ...(question.allowOwn ? [SURVEY_BUTTONS[locale].own] : []),
    ...(question.kind === 'MULTI' ? [SURVEY_BUTTONS[locale].done] : []),
  ]

  return (
    <>
      {labels.map((label, index) => (
        <span className="special-chat__button" key={`${String(index)}-${label}`}>
          {label}
        </span>
      ))}
    </>
  )
}
