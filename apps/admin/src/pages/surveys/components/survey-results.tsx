import { useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import { surveyText } from '@positive/contracts'
import type { AdminSurvey, SurveyResults } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatPercent, formatPoints } from '../../../shared/format/format'
import { useLocale, useT, useTPlural } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { Sheet } from '../../../shared/ui/sheet'
import { fromLocalInput, toLocalInput } from '../draft'
import { useSurveyAction, useSurveyAnswers, useSurveyResults } from '../hooks'
import type { AnswerChoice } from '../hooks'
import { percentOf, surveyDay, surveyState } from '../words'
import { Moment } from './fields'
import { SurveyHead } from './survey-head'

/**
 * Итоги опроса. Нажали на строку — видно, кто так ответил. «Открыли» не показываем:
 * Telegram этого не сообщает.
 */

type Question = SurveyResults['questions'][number]

export function SurveyResultsView({ survey }: { survey: AdminSurvey }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const results = useSurveyResults(survey)
  const [choice, setChoice] = useState<AnswerChoice | null>(null)
  const state = surveyState(survey, t, locale)
  const hasOwn = results.data?.questions.some((question) => question.own > 0) === true

  return (
    <>
      <div className="survey-results__head">
        <SurveyHead>
          <h1 className="page__title">{survey.title}</h1>
          <p className="page__subtitle survey-results__meta">
            <span className={`chip chip--${state.tone}`}>{state.text}</span>{' '}
            {survey.venues.map((venue) => venue.brandName).join(', ')}
            {survey.launchedAt === null
              ? null
              : `, ${fill(t('surveys.results.launched'), { when: surveyDay(survey.launchedAt, locale) })}`}
          </p>
        </SurveyHead>
        <Actions survey={survey} />
      </div>

      {survey.can.copy ? null : <p className="field__hint">{t('surveys.results.partial')}</p>}
      {survey.status === 'DRAFT' ? null : (
        <>
          <Totals survey={survey} />
          {results.isError ? (
            <div className="state state--error" role="alert">
              <p className="state__title">{t('common.error.title')}</p>
              <p className="state__hint">{results.error.message}</p>
              <button
                className="button button--primary"
                type="button"
                onClick={() => {
                  void results.refetch()
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : results.data === undefined ? (
            <div className="state" role="status">
              <p className="state__title">{t('common.loading')}</p>
            </div>
          ) : (
            <div className="constructor survey-results">
              <div className="constructor__main">
                {results.data.questions.map((question, index) => (
                  <Bars
                    key={index}
                    survey={survey}
                    index={index}
                    question={question}
                    choice={choice}
                    onChoose={setChoice}
                  />
                ))}
              </div>
              <div className="constructor__main">
                {choice === null ? (
                  <section className="panel">
                    <h2 className="panel__title">{t('surveys.results.who')}</h2>
                    <p className="field__hint">{t('surveys.results.whoHint')}</p>
                  </section>
                ) : (
                  <People survey={survey} choice={choice} />
                )}
                {hasOwn ? <Own survey={survey} /> : null}
              </div>
            </div>
          )}
        </>
      )}
    </>
  )
}

function Actions({ survey }: { survey: AdminSurvey }): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const action = useSurveyAction()
  const [isStopping, setIsStopping] = useState(false)
  /** Новый конец срока. null — его не меняют. */
  const [until, setUntil] = useState<string | null>(null)
  const endsAt = until === null ? null : fromLocalInput(until)

  return (
    <div className="survey-results__actions">
      <div className="page__buttons">
        {survey.can.copy ? (
          <button
            className="button"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              action.mutate(
                { kind: 'copy', id: survey.id },
                {
                  onSuccess: (copy) => {
                    void navigate(`/reviews/surveys/${copy.id}`)
                  },
                },
              )
            }}
          >
            {t('surveys.results.copy')}
          </button>
        ) : null}
        {survey.can.stop ? (
          <button
            className="button"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              setUntil(survey.endsAt === null ? '' : toLocalInput(new Date(survey.endsAt)))
            }}
          >
            {t('surveys.extend')}
          </button>
        ) : null}
        {survey.can.stop ? (
          <button
            className="button button--danger"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              setIsStopping(true)
            }}
          >
            {t('surveys.results.stop')}
          </button>
        ) : null}
      </div>
      {action.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {action.error.message}
        </p>
      ) : null}
      {until === null ? null : (
        <Sheet
          title={t('surveys.extend.title')}
          onClose={() => {
            setUntil(null)
          }}
        >
          <Moment
            id="survey-until"
            label={t('surveys.endsAt')}
            hint={t('surveys.extend.hint')}
            value={until}
            onChange={setUntil}
          />
          <button
            className="button button--primary"
            type="button"
            disabled={action.isPending || endsAt === null}
            onClick={() => {
              if (endsAt === null) {
                return
              }
              action.mutate(
                { kind: 'extend', id: survey.id, endsAt },
                {
                  onSettled: () => {
                    setUntil(null)
                  },
                },
              )
            }}
          >
            {t('surveys.extend.confirm')}
          </button>
        </Sheet>
      )}
      {isStopping ? (
        <Sheet
          title={t('surveys.stop.title')}
          onClose={() => {
            setIsStopping(false)
          }}
        >
          <p className="page__subtitle">{t('surveys.stop.text')}</p>
          <button
            className="button button--danger"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              action.mutate(
                { kind: 'stop', id: survey.id },
                {
                  onSettled: () => {
                    setIsStopping(false)
                  },
                },
              )
            }}
          >
            {t('surveys.stop.confirm')}
          </button>
        </Sheet>
      ) : null}
    </div>
  )
}

function Totals({ survey }: { survey: AdminSurvey }): ReactElement {
  const t = useT()
  const { counts, gift } = survey
  const rows: ReadonlyArray<{
    readonly label: TranslationKey
    readonly value: string | number
    readonly note?: string
    readonly main?: true
  }> = [
    { label: 'surveys.total.sent', value: counts.sent },
    { label: 'surveys.total.started', value: counts.started },
    {
      label: 'surveys.total.finished',
      value: counts.finished,
      main: true,
      ...(counts.sent === 0 ? {} : { note: `${String(percentOf(counts.finished, counts.sent))}%` }),
    },
    ...(gift === null
      ? []
      : [
          {
            label: 'surveys.total.gifts' as const,
            value: counts.giftsIssued,
            note: fill(t('surveys.total.of'), { n: gift.limit }),
          },
        ]),
    ...(gift?.kind === 'POINTS'
      ? [
          {
            label: 'surveys.total.points' as const,
            value: formatPoints(counts.giftsIssued * gift.amount),
          },
        ]
      : []),
  ]

  return (
    <>
      <dl className="broadcast-stats survey-numbers">
        {rows.map((row) => (
          <div className="broadcast-stats__item" key={row.label}>
            <dt className="broadcast-stats__label">{t(row.label)}</dt>
            <dd
              className={
                row.main === true
                  ? 'broadcast-stats__value survey-numbers__main'
                  : 'broadcast-stats__value'
              }
            >
              {row.value}
              {row.note === undefined ? null : <small> {row.note}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {counts.giftsPending > 0 ? (
        <p className="field__hint">
          {fill(t('surveys.total.pending'), { n: counts.giftsPending })}
        </p>
      ) : null}
    </>
  )
}

/** Подпись строки ответа: оценка числом, вариант — текстом. */
const labelOf = (survey: AdminSurvey, index: number, value: number, locale: string): string => {
  const question = survey.questions[index]
  const option = question?.options.find((item) => item.id === value)
  return option === undefined
    ? String(value)
    : surveyText(option.texts, locale, survey.sourceLocale)
}

function Bars({
  survey,
  index,
  question,
  choice,
  onChoose,
}: {
  survey: AdminSurvey
  index: number
  question: Question
  choice: AnswerChoice | null
  onChoose: (choice: AnswerChoice) => void
}): ReactElement {
  const t = useT()
  const locale = useLocale()
  const asked = survey.questions[index]
  const isRating = asked?.kind === 'RATING'
  const rows = [
    ...question.rows.map(({ value, count }) => ({
      label: labelOf(survey, index, value, locale),
      count,
      choice: { question: index, value },
    })),
    ...(asked?.allowOwn === true
      ? [
          {
            label: t('surveys.ownAnswer'),
            count: question.own,
            choice: { question: index, own: true as const },
          },
        ]
      : []),
  ]

  return (
    <section className="panel" aria-labelledby={`survey-result-${String(index)}`}>
      <div>
        <h2 className="panel__title" id={`survey-result-${String(index)}`}>
          {index + 1}. {surveyText(asked?.texts ?? {}, locale, survey.sourceLocale)}
        </h2>
        <p className="field__hint">
          {question.average === null
            ? asked === undefined || isRating
              ? null
              : `${t(`surveys.about.${asked.kind}`)}. `
            : `${fill(t('surveys.results.average'), { n: formatPercent(question.average) })}. `}
          {fill(t('surveys.results.answers'), { n: question.answers })}
        </p>
      </div>
      <ul className={isRating ? 'review-bars' : 'review-bars survey-bars'}>
        {rows.map((row) => {
          const isOn = JSON.stringify(row.choice) === JSON.stringify(choice)
          const share = percentOf(row.count, question.answers)
          return (
            <li key={JSON.stringify(row.choice)}>
              <button
                className={isOn ? 'survey-bar survey-bar--on' : 'survey-bar'}
                type="button"
                aria-pressed={isOn}
                disabled={row.count === 0}
                onClick={() => {
                  onChoose(row.choice)
                }}
              >
                <span className="survey-bar__label">{row.label}</span>
                <span className="review-bars__track">
                  <span className="review-bars__fill" style={{ width: `${String(share)}%` }} />
                </span>
                <span className="survey-bar__count">
                  <b>{row.count}</b>
                  <span>{share}%</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Кто выбрал эту строку. */
function People({ survey, choice }: { survey: AdminSurvey; choice: AnswerChoice }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const { question = 0, value } = choice
  const title =
    value === undefined
      ? t('surveys.ownAnswer')
      : survey.questions[question]?.kind === 'RATING'
        ? fill(t('surveys.results.rated'), { n: value })
        : labelOf(survey, question, value, locale)

  return <Answers survey={survey} choice={choice} title={title} by="guest" />
}

/** Свои ответы — словами гостей, по всем вопросам сразу. */
function Own({ survey }: { survey: AdminSurvey }): ReactElement {
  const t = useT()
  return (
    <Answers survey={survey} choice={{ own: true }} title={t('surveys.results.own')} by="text" />
  )
}

function Answers({
  survey,
  choice,
  title,
  by,
}: {
  survey: AdminSurvey
  choice: AnswerChoice
  title: string
  /** Что крупно: имя гостя или его слова. */
  by: 'guest' | 'text'
}): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const locale = useLocale()
  const answers = useSurveyAnswers(survey.id, choice)
  const items = answers.data?.pages.flatMap((page) => page.items) ?? []
  const total = answers.data?.pages[0]?.total ?? 0

  return (
    <section className="panel">
      <div>
        <h2 className="panel__title">{title}</h2>
        {answers.data === undefined ? null : (
          <p className="field__hint">
            {by === 'text'
              ? fill(t('surveys.results.answers'), { n: total })
              : fill(tp('overview.guests', total), { n: total })}
          </p>
        )}
      </div>
      {answers.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : answers.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {answers.error.message}
        </p>
      ) : (
        <ul className="survey-answers">
          {items.map((item) => {
            const guest = item.guestName ?? t('surveys.results.noName')
            const asked = surveyText(
              survey.questions[item.question]?.texts ?? {},
              locale,
              survey.sourceLocale,
            )
            return (
              <li key={item.id}>
                {by === 'text' ? <p>{item.text}</p> : <b>{guest}</b>}
                <span>
                  {by === 'text'
                    ? `${guest}, ${item.venue}. ${asked}`
                    : [item.venue, item.text === null ? '' : `«${item.text}»`]
                        .filter((part) => part !== '')
                        .join('. ')}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {answers.hasNextPage ? (
        <button
          className="survey-link"
          type="button"
          disabled={answers.isFetchingNextPage}
          onClick={() => {
            void answers.fetchNextPage()
          }}
        >
          {fill(t('surveys.results.more'), { n: total - items.length })}
        </button>
      ) : null}
    </section>
  )
}
