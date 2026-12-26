import { useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import type { SurveyFormOptions, SurveyLocale } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { inputOf, problemsOf } from '../draft'
import type { StepProblem, SurveyDraft, SurveyStep } from '../draft'
import { useSaveSurvey, useSurveyAction, useSurveyPreview, useSurveyTest } from '../hooks'
import type { SavedSurvey } from '../hooks'
import { Glyph } from './fields'
import { GuestSide } from './guest-side'
import { StepAudience } from './step-audience'
import { StepCheck } from './step-check'
import { StepGift } from './step-gift'
import { StepQuestions } from './step-questions'
import { SurveyHead } from './survey-head'
import { SurveyTest } from './survey-test'

/**
 * Создание опроса: вопросы → кому и когда → подарок → проверка.
 *
 * ЗАПУСКАЕТСЯ ТО, ЧТО НА ЭКРАНЕ: сначала сохраняем, потом запускаем сохранённую версию.
 * Запуск не прошёл — черновик уже есть, и второе нажатие не заведёт второй опрос.
 */

const STEPS: ReadonlyArray<{ readonly step: SurveyStep; readonly label: TranslationKey }> = [
  { step: 1, label: 'surveys.step.questions' },
  { step: 2, label: 'surveys.step.audience' },
  { step: 3, label: 'surveys.step.gift' },
  { step: 4, label: 'surveys.step.check' },
]

export interface StepProps {
  readonly draft: SurveyDraft
  readonly options: SurveyFormOptions
  readonly onChange: (draft: SurveyDraft) => void
}

export function SurveyEditor({
  options,
  initial,
  saved: opened,
}: {
  options: SurveyFormOptions
  initial: SurveyDraft
  saved: SavedSurvey | null
}): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const [draft, setDraft] = useState(initial)
  const [saved, setSaved] = useState(opened)
  const [step, setStep] = useState<SurveyStep>(1)
  const [locale, setLocale] = useState<SurveyLocale>(initial.sourceLocale)
  const [open, setOpen] = useState(initial.questions[0]?.key ?? 0)
  /** Ошибки шага — после нажатия «Дальше»: пустая форма не должна ругаться с порога. */
  const [showsProblems, setShowsProblems] = useState(false)
  const save = useSaveSurvey()
  const action = useSurveyAction()
  const test = useSurveyTest()
  const preview = useSurveyPreview({
    venueIds: [...draft.venueIds],
    audience: draft.audience,
    withGift: draft.giftKind !== 'NONE',
  })

  const problems = problemsOf(draft, options.venues, new Date())
  const blocking = problems.filter((problem) => problem.step <= step)
  const busy = save.isPending || action.isPending || test.isPending

  const change = (next: SurveyDraft): void => {
    setDraft(next)
    save.reset()
    action.reset()
    test.reset()
  }

  const go = (next: SurveyStep): void => {
    setShowsProblems(false)
    setStep(next)
    window.scrollTo({ top: 0 })
  }

  const store = async (): Promise<SavedSurvey | null> => {
    const input = inputOf(draft)
    if (input === null) {
      setShowsProblems(true)
      return null
    }
    const survey = await save.mutateAsync({ input, saved })
    const next = { id: survey.id, version: survey.version }
    setSaved(next)
    return next
  }

  const saveDraft = async (): Promise<void> => {
    if ((await store()) !== null) {
      await navigate('/reviews?tab=surveys')
    }
  }

  const launch = async (): Promise<void> => {
    if (problems.length > 0) {
      setShowsProblems(true)
      return
    }
    const stored = await store()
    if (stored !== null) {
      await action.mutateAsync({ kind: 'launch', ...stored })
      await navigate(`/reviews/surveys/${stored.id}`, { replace: true })
    }
  }

  /** На пробу уходит то, что на экране: сначала сохраняем. */
  const tryOut = async (): Promise<void> => {
    const stored = await store()
    if (stored !== null) {
      await test.mutateAsync(stored.id)
    }
  }

  /** Отказ показывает сама мутация — здесь его только не теряем в консоль. */
  const run = (work: () => Promise<void>): void => {
    if (!busy) {
      work().catch(() => undefined)
    }
  }

  const stepProps: StepProps = { draft, options, onChange: change }
  // Черновик сохраняется и недописанным: мешает только то, без чего его не записать.
  const shown = step === 4 ? problems : blocking
  const failure = save.error ?? action.error ?? test.error

  return (
    <>
      <SurveyHead>
        <h1 className="page__title">{t(opened === null ? 'surveys.new' : 'surveys.draft')}</h1>
      </SurveyHead>

      <ol className="steps survey-steps">
        {STEPS.map((item) => (
          <li key={item.step}>
            <button
              className={
                item.step === step
                  ? 'steps__item steps__item--on'
                  : item.step < step
                    ? 'steps__item steps__item--done'
                    : 'steps__item'
              }
              type="button"
              disabled={item.step > step}
              aria-label={t(item.label)}
              aria-current={item.step === step ? 'step' : undefined}
              onClick={() => {
                go(item.step)
              }}
            >
              <span className="steps__n">
                {item.step < step ? <Glyph name="check" /> : item.step}
              </span>
              <span className="survey-steps__name">{t(item.label)}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="constructor">
        <div className="constructor__main">
          {step === 1 ? (
            <StepQuestions
              {...stepProps}
              locale={locale}
              onLocale={setLocale}
              open={open}
              onOpen={setOpen}
            />
          ) : step === 2 ? (
            <StepAudience {...stepProps} preview={preview} />
          ) : step === 3 ? (
            <StepGift {...stepProps} willReceive={preview.data?.willReceive ?? null} />
          ) : (
            <>
              <StepCheck {...stepProps} preview={preview.data} onStep={go} />
              <button
                className="survey-link"
                type="button"
                disabled={busy}
                onClick={() => {
                  run(tryOut)
                }}
              >
                {t('surveys.test')}
              </button>
            </>
          )}

          {showsProblems && shown.length > 0 ? <Problems problems={shown} /> : null}
          {failure === null ? null : (
            <p className="state__hint state__hint--error" role="alert">
              {failure.message}
            </p>
          )}

          <div className="panel__actions survey-actions">
            {step === 1 ? null : (
              <button
                className="button"
                type="button"
                onClick={() => {
                  go((step - 1) as SurveyStep)
                }}
              >
                {t('surveys.prev')}
              </button>
            )}
            {step === 1 || (step === 4 && options.canLaunch) ? (
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  run(saveDraft)
                }}
              >
                {save.isPending ? t('common.saving') : t('surveys.saveDraft')}
              </button>
            ) : null}
            {step < 4 ? (
              <button
                className="button button--primary"
                type="button"
                onClick={() => {
                  if (blocking.length > 0) {
                    setShowsProblems(true)
                  } else {
                    go((step + 1) as SurveyStep)
                  }
                }}
              >
                {t('surveys.next')}
              </button>
            ) : (
              <button
                className="button button--primary"
                type="button"
                disabled={busy}
                onClick={() => {
                  run(options.canLaunch ? launch : saveDraft)
                }}
              >
                {busy
                  ? t('common.saving')
                  : t(options.canLaunch ? 'surveys.launch' : 'surveys.saveDraft')}
              </button>
            )}
          </div>
        </div>

        <GuestSide
          draft={draft}
          venues={options.venues}
          question={
            step === 1 ? draft.questions.findIndex((question) => question.key === open) : null
          }
          locale={step === 1 ? locale : draft.sourceLocale}
        />
      </div>

      {test.data === undefined ? null : <SurveyTest link={test.data} onClose={test.reset} />}
    </>
  )
}

function Problems({ problems }: { problems: readonly StepProblem[] }): ReactElement {
  const t = useT()

  return (
    <ul className="survey-problems" role="alert">
      {problems.map((problem) => (
        <li key={`${problem.code}-${String(problem.question)}`}>
          {problem.question === undefined
            ? t(`surveys.problem.${problem.code}` as TranslationKey)
            : fill(t(`surveys.problem.${problem.code}` as TranslationKey), {
                n: problem.question + 1,
              })}
        </li>
      ))}
    </ul>
  )
}
