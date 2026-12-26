import type { ReactElement } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'

import { useAuth } from '../../shared/auth/auth-context'
import { useLocale, useT } from '../../shared/i18n'
import { useNetwork } from '../../shared/network/use-network'
import { SurveyHead } from './components/survey-head'
import { SurveyEditor } from './components/survey-editor'
import { SurveyResultsView } from './components/survey-results'
import { draftOf, newDraft } from './draft'
import { isClosed, useSurvey, useSurveyOptions } from './hooks'
import { templateDraft } from './templates'

/**
 * Один опрос — `/reviews/surveys/new` и `/reviews/surveys/:id`. docs/03, раздел 5.
 * Черновик открывается на правку, запущенный — итогами.
 */
export function SurveyPage(): ReactElement {
  const { id } = useParams()

  return (
    <section className="page">
      {/* key — другой опрос начинается с чистой формы. */}
      {id === 'new' || id === undefined ? <NewSurvey /> : <KnownSurvey key={id} id={id} />}
    </section>
  )
}

function NewSurvey(): ReactElement {
  const t = useT()
  const locale = useLocale()
  const [params] = useSearchParams()
  const { session } = useAuth()
  const network = useNetwork()
  const options = useSurveyOptions()

  if (options.data === undefined || network.isPending) {
    return <Waiting error={options.error} onRetry={options.refetch} />
  }

  const { venues } = options.data
  const here = venues.filter((venue) => venue.tenantId === session?.subject.tenantId)
  const start = network.showsAll || here.length === 0 ? venues : here

  return (
    <SurveyEditor
      options={options.data}
      saved={null}
      initial={newDraft(
        locale,
        start.map((venue) => venue.tenantId),
        templateDraft(params.get('template'), locale, t),
      )}
    />
  )
}

function KnownSurvey({ id }: { id: string }): ReactElement {
  const survey = useSurvey(id)
  const options = useSurveyOptions()

  if (survey.data === undefined) {
    return <Waiting error={survey.error} onRetry={survey.refetch} />
  }
  if (!survey.data.can.edit) {
    return <SurveyResultsView survey={survey.data} />
  }
  if (options.data === undefined) {
    return <Waiting error={options.error} onRetry={options.refetch} />
  }

  return (
    <SurveyEditor
      options={options.data}
      saved={{ id, version: survey.data.version }}
      initial={draftOf(survey.data)}
    />
  )
}

function Waiting({
  error,
  onRetry,
}: {
  error: Error | null
  onRetry: () => Promise<unknown>
}): ReactElement {
  const t = useT()

  return (
    <>
      <SurveyHead>
        <h1 className="page__title">{t('surveys.one')}</h1>
      </SurveyHead>
      {error === null ? (
        <div className="state" role="status">
          <p className="state__title">{t('common.loading')}</p>
        </div>
      ) : isClosed(error) ? (
        <div className="state" role="alert">
          <p className="state__title">{t('surveys.notFound')}</p>
        </div>
      ) : (
        <div className="state state--error" role="alert">
          <p className="state__title">{t('common.error.title')}</p>
          <p className="state__hint">{error.message}</p>
          <button
            className="button button--primary"
            type="button"
            onClick={() => {
              void onRetry()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      )}
    </>
  )
}
