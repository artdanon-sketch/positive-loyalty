import type { ReactElement } from 'react'
import type { SurveyPreview } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatMoney } from '../../../shared/format/format'
import { useLocale, useT, useTPlural } from '../../../shared/i18n'
import { AUDIENCE_SEGMENTS } from '../../reviews/broadcast-draft'
import { chosenCertificates, limitOf, maxCostOf, pointsOf } from '../draft'
import type { SurveyStep } from '../draft'
import { giftName, surveyDay } from '../words'
import type { StepProps } from './survey-editor'

/** Шаг 4: всё решение одной фразой и четырьмя строками. Запускает только владелец. */
export function StepCheck({
  draft,
  options,
  preview,
  onStep,
}: Omit<StepProps, 'onChange'> & {
  readonly preview: SurveyPreview | undefined
  readonly onStep: (step: SurveyStep) => void
}): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const locale = useLocale()
  const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    options.venues
      .filter((venue) => draft.venueIds.includes(venue.tenantId))
      .map((venue) => venue.brandName),
  )
  const count = draft.questions.length
  const questions = fill(tp('surveys.questions', count), { n: count })
  const amount = pointsOf(draft)
  const gift = giftName(
    draft.giftKind === 'NONE'
      ? null
      : draft.giftKind === 'POINTS'
        ? { kind: 'POINTS', amount: amount ?? 0 }
        : {
            kind: 'CERTIFICATE',
            title: chosenCertificates(draft, options.venues)[0]?.title ?? '—',
          },
    t,
    tp,
  )
  const limit = limitOf(draft)
  const cost = maxCostOf(draft, options.venues)
  const segment = AUDIENCE_SEGMENTS.find(
    (item) => JSON.stringify(item.audience) === JSON.stringify(draft.audience),
  )
  const day = (value: string): string => (value === '' ? '—' : surveyDay(value, locale, true))

  const lines: ReadonlyArray<{
    readonly step: SurveyStep
    readonly label: string
    readonly value: string
    readonly note: string
  }> = [
    { step: 1, label: t('surveys.step.questions'), value: questions, note: draft.title },
    {
      step: 2,
      label: t('surveys.who'),
      value: `${t(segment === undefined ? 'surveys.audience.tag' : `surveys.segment.${segment.id}`)} · ${names}`,
      note:
        preview === undefined
          ? t('broadcasts.preview.counting')
          : fill(t('surveys.check.guests'), {
              yes: preview.willReceive,
              no: preview.found - preview.willReceive,
            }),
    },
    {
      step: 2,
      label: t('surveys.when'),
      value: draft.sendMode === 'NOW' ? t('surveys.when.NOW') : day(draft.startsAt),
      note: fill(t('surveys.check.until'), { when: day(draft.endsAt) }),
    },
    {
      step: 3,
      label: t('surveys.gift.label'),
      value:
        draft.giftKind === 'NONE' || limit === null
          ? gift
          : `${gift} · ${fill(tp('surveys.cost.gifts', limit), { n: limit })}`,
      note:
        draft.giftKind === 'NONE'
          ? ''
          : cost === null
            ? t('surveys.cost.unknown')
            : `${t('surveys.cost.max')} ${formatMoney(cost)}`,
    },
  ]

  return (
    <>
      {preview === undefined ? null : (
        <p className="special-summary">
          {fill(tp('surveys.check.summary', preview.willReceive), {
            n: preview.willReceive,
            venues: names,
            questions,
          })}{' '}
          {draft.giftKind === 'NONE'
            ? t('surveys.check.noGift')
            : fill(t('surveys.check.gift'), { gift })}
        </p>
      )}

      <section className="panel">
        <dl className="survey-check">
          {lines.map((line) => (
            <div className="survey-check__row" key={line.label}>
              <dt>{line.label}</dt>
              <dd>
                {line.value}
                {line.note === '' ? null : <span>{line.note}</span>}
              </dd>
              <dd className="survey-check__edit">
                <button
                  className="survey-link"
                  type="button"
                  aria-label={`${t('surveys.check.edit')}: ${line.label}`}
                  onClick={() => {
                    onStep(line.step)
                  }}
                >
                  {t('surveys.check.edit')}
                </button>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="field__hint">
        {t(options.canLaunch ? 'surveys.check.final' : 'surveys.check.ownerOnly')}
      </p>
    </>
  )
}
