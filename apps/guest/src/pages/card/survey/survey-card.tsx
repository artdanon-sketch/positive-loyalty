import { useEffect, useState } from 'react'
import type { ReactElement, RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { SURVEY_BUTTONS, surveyCardText } from '@positive/contracts'
import type { GuestSurvey } from '@positive/contracts'

import { useSheet } from '../../../shared/sheet/use-sheet'
import { takeLinkedSurvey } from '../../../shared/survey/linked-survey'
import { useSurveys } from './hooks'
import { SurveyRefusal } from './survey-refusal'
import { SurveySheet } from './survey-sheet'

const SHEET = 'survey:'

/** Номер открытого опроса — в записи истории: лист не зависит от карточки под ним. */
const openedIn = (state: unknown): string | null => {
  const sheet = (state as { sheet?: unknown } | null)?.sheet
  return typeof sheet === 'string' && sheet.startsWith(SHEET) ? sheet.slice(SHEET.length) : null
}

/**
 * Опрос на главной — тот же, что в Telegram: начал там, дописал здесь. docs/02, раздел 5.22.
 *
 * Карточка одна, даже если заведения позвали дважды: сначала опрос открытого заведения.
 * Слова — на языке опроса (`survey.locale`), а не экрана: вопрос и кнопка под ним не
 * должны говорить на разных.
 */
export function SurveyCard({ tenantId }: { tenantId: string }): ReactElement {
  const surveys = useSurveys()
  const location = useLocation()
  const navigate = useNavigate()
  const items = surveys.data?.items ?? []
  const survey = items.find((item) => item.tenantId === tenantId) ?? items[0] ?? null

  const id = openedIn(location.state) ?? survey?.id ?? null
  const answering = useSheet(`${SHEET}${id ?? ''}`)
  const refusing = useSheet('survey-refusal')
  // Отказались — карточки уже нет, а лист ещё предлагает передумать.
  const [refused, setRefused] = useState<GuestSurvey | null>(null)

  // Проверяем на каждый переход: уведомление открывает и уже стоящую на экране карту.
  useEffect(() => {
    const linked = takeLinkedSurvey()
    if (linked !== null) {
      void navigate('.', { state: { sheet: `${SHEET}${linked}` } })
    }
  }, [location.key, navigate])

  // Листы — рядом с карточкой, а не внутри: она исчезает раньше, чем гость их закроет.
  return (
    <>
      {survey === null || survey.question === null ? null : (
        <Card
          survey={survey}
          question={survey.question}
          titled={survey.tenantId !== tenantId}
          answerRef={answering.trigger}
          refuseRef={refusing.trigger}
          onAnswer={answering.show}
          onRefuse={() => {
            setRefused(survey)
            refusing.show()
          }}
        />
      )}
      {id !== null && answering.open ? (
        <SurveySheet
          id={id}
          first={items.find((item) => item.id === id) ?? null}
          onClose={answering.close}
        />
      ) : null}
      {refused !== null && refusing.open ? (
        <SurveyRefusal survey={refused} onClose={refusing.close} />
      ) : null}
    </>
  )
}

function Card({
  survey: { locale, total, gift, venue },
  question,
  titled,
  answerRef,
  refuseRef,
  onAnswer,
  onRefuse,
}: {
  survey: GuestSurvey
  question: NonNullable<GuestSurvey['question']>
  /** Опрос не от открытого заведения — говорим, от чьего. */
  titled: boolean
  answerRef: RefObject<HTMLButtonElement>
  refuseRef: RefObject<HTMLButtonElement>
  onAnswer: () => void
  onRefuse: () => void
}): ReactElement {
  const text = surveyCardText({ position: question.position, total, gift }, locale)

  return (
    <section className="survey-card" aria-labelledby="survey-title" lang={locale}>
      <h2 className="survey-card__title" id="survey-title">
        {question.text}
      </h2>
      <p className="survey-card__note">{titled ? `${venue}. ${text.note}` : text.note}</p>
      <button
        ref={answerRef}
        className="survey-card__button"
        type="button"
        aria-haspopup="dialog"
        onClick={onAnswer}
      >
        {text.action}
      </button>
      <button
        ref={refuseRef}
        className="survey-card__close"
        type="button"
        aria-haspopup="dialog"
        aria-label={SURVEY_BUTTONS[locale].decline}
        onClick={onRefuse}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </section>
  )
}
