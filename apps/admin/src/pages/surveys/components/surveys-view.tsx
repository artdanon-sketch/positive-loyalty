import type { ReactElement } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { AdminSurvey, AdminSurveysList } from '@positive/contracts'

import { useAuth } from '../../../shared/auth/auth-context'
import { fill } from '../../../shared/format/fill'
import { useLocale, useT, useTPlural } from '../../../shared/i18n'
import { useNetwork } from '../../../shared/network/use-network'
import { TEMPLATES } from '../templates'
import { giftName, percentOf, surveyGift, surveyState } from '../words'
import { Glyph } from './fields'

/**
 * Вкладка «Опросы» в «Общении». docs/03, раздел 5 · макет утверждён владельцем 26.12.2026.
 * Сервер отдаёт владельцу опросы всей сети; открыто одно заведение — показываем его опросы.
 */
export function SurveysView({
  surveys,
}: {
  surveys: UseQueryResult<AdminSurveysList, Error>
}): ReactElement {
  const t = useT()
  const { session } = useAuth()
  const { showsAll } = useNetwork()

  if (surveys.isPending) {
    return (
      <div className="state" role="status">
        <p className="state__title">{t('common.loading')}</p>
      </div>
    )
  }

  if (surveys.isError) {
    return (
      <div className="state state--error" role="alert">
        <p className="state__title">{t('common.error.title')}</p>
        <p className="state__hint">{surveys.error.message}</p>
        <button
          className="button button--primary"
          type="button"
          onClick={() => {
            void surveys.refetch()
          }}
        >
          {t('common.retry')}
        </button>
      </div>
    )
  }

  const items = showsAll
    ? surveys.data.items
    : surveys.data.items.filter((survey) =>
        survey.venues.some((venue) => venue.tenantId === session?.subject.tenantId),
      )

  return (
    <>
      {items.length === 0 ? (
        <div className="state">
          <p className="state__title">{t('surveys.empty.title')}</p>
          <p className="state__hint">{t('surveys.empty.hint')}</p>
        </div>
      ) : (
        <ul className="survey-list">
          {items.map((survey) => (
            <li key={survey.id}>
              <Row survey={survey} />
            </li>
          ))}
        </ul>
      )}

      <section className="survey-templates" aria-labelledby="survey-templates">
        <h2 className="panel__title" id="survey-templates">
          {t('surveys.templates')}
        </h2>
        <div className="template-grid">
          {TEMPLATES.map((template) => (
            <Link
              key={template}
              className="template survey-template"
              to={`/reviews/surveys/new?template=${template}`}
            >
              <b className="template__name">{t(`surveys.template.${template}.name`)}</b>
              <span className="template__caption">{t(`surveys.template.${template}.about`)}</span>
            </Link>
          ))}
        </div>
      </section>
    </>
  )
}

function Row({ survey }: { survey: AdminSurvey }): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const locale = useLocale()
  const state = surveyState(survey, t, locale)
  const { counts, gift } = survey

  return (
    <Link className="survey-row" to={`/reviews/surveys/${survey.id}`}>
      <div className="survey-row__main">
        <b className="survey-row__title">{survey.title}</b>
        <span className="survey-row__meta">
          <span className={`chip chip--${state.tone}`}>{state.text}</span>
          <span>{survey.venues.map((venue) => venue.brandName).join(', ')}</span>
        </span>
      </div>

      <div className="survey-row__count">
        {survey.status === 'DRAFT' ? (
          <span>{t('surveys.row.draft')}</span>
        ) : survey.status === 'SCHEDULED' ? (
          <>
            <b>{counts.willReceive}</b>{' '}
            <span>{tp('surveys.row.willReceive', counts.willReceive)}</span>
          </>
        ) : (
          <>
            <b>{counts.finished}</b>{' '}
            <span>
              {fill(tp('surveys.row.answered', counts.finished), { of: counts.willReceive })}
            </span>
            <span className="review-bars__track">
              <span
                className="review-bars__fill"
                style={{ width: `${String(percentOf(counts.finished, counts.willReceive))}%` }}
              />
            </span>
          </>
        )}
      </div>

      <div className="survey-row__gift">
        <b>{giftName(surveyGift(survey), t, tp)}</b>
        {gift === null || survey.status === 'DRAFT' || survey.status === 'SCHEDULED' ? null : (
          <span>
            {counts.giftsIssued >= gift.limit
              ? fill(t('surveys.row.giftsOver'), { limit: gift.limit })
              : fill(t('surveys.row.gifts'), { n: counts.giftsIssued, limit: gift.limit })}
          </span>
        )}
      </div>
      <span className="survey-row__go">
        <Glyph name="next" />
      </span>
    </Link>
  )
}
