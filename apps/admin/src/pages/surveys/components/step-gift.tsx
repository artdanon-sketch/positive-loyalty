import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { SurveyGiftsOver } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatMoney, formatPoints } from '../../../shared/format/format'
import { useT, useTPlural } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { chosenCertificates, limitOf, maxCostOf, pointsOf } from '../draft'
import type { GiftKind } from '../draft'
import { Pick } from './fields'
import type { StepProps } from './survey-editor'

/** Шаг 3: подарок и во сколько он обойдётся самое большее — до запуска, а не после. */

const KINDS: ReadonlyArray<{ readonly value: GiftKind; readonly label: TranslationKey }> = [
  { value: 'NONE', label: 'surveys.gift.none' },
  { value: 'POINTS', label: 'surveys.gift.POINTS' },
  { value: 'CERTIFICATE', label: 'surveys.gift.CERTIFICATE' },
]

const OVER: ReadonlyArray<{ readonly value: SurveyGiftsOver; readonly label: TranslationKey }> = [
  { value: 'KEEP_ASKING', label: 'surveys.over.KEEP_ASKING' },
  { value: 'FINISH', label: 'surveys.over.FINISH' },
]

export function StepGift({
  draft,
  options,
  onChange,
  willReceive,
}: StepProps & { readonly willReceive: number | null }): ReactElement {
  const t = useT()
  const amount = pointsOf(draft)
  const hasGift = draft.giftKind !== 'NONE'

  return (
    <>
      <section className="panel">
        <h2 className="constructor__section">{t('surveys.gift.title')}</h2>
        <Pick
          label={t('surveys.gift.label')}
          hint={t('surveys.gift.hint')}
          options={KINDS.map((kind) => ({ value: kind.value, label: t(kind.label) }))}
          isOn={(kind) => kind === draft.giftKind}
          onPick={(giftKind) => {
            onChange({ ...draft, giftKind })
          }}
        />

        {draft.giftKind === 'CERTIFICATE' ? (
          <Certificates draft={draft} options={options} onChange={onChange} />
        ) : null}

        {hasGift ? (
          <div className="panel__grid">
            {draft.giftKind === 'POINTS' ? (
              <div className="field">
                <label className="field__label" htmlFor="survey-points">
                  {t('surveys.gift.points')}
                </label>
                <input
                  className="field__input"
                  id="survey-points"
                  autoComplete="off"
                  inputMode="decimal"
                  type="text"
                  value={draft.points}
                  onChange={(event) => {
                    onChange({ ...draft, points: event.target.value })
                  }}
                />
                <p className="field__hint">
                  {amount === null
                    ? t('surveys.problem.POINTS')
                    : fill(t('surveys.gift.pointsHint'), { money: formatMoney(amount) })}
                </p>
              </div>
            ) : null}
            <div className="field">
              <label className="field__label" htmlFor="survey-limit">
                {t('surveys.gift.limit')}
              </label>
              <input
                className="field__input"
                id="survey-limit"
                autoComplete="off"
                inputMode="numeric"
                type="text"
                value={draft.limit}
                onChange={(event) => {
                  onChange({ ...draft, limit: event.target.value })
                }}
              />
              <p className="field__hint">{t('surveys.gift.limitHint')}</p>
            </div>
          </div>
        ) : null}

        {hasGift ? <p className="special-tip">{t('surveys.gift.tip')}</p> : null}
      </section>

      {hasGift ? (
        <>
          <Cost draft={draft} options={options} willReceive={willReceive} />
          <section className="panel">
            <h2 className="constructor__section">{t('surveys.over.title')}</h2>
            <Pick
              label={t('surveys.over.label')}
              hint={t('surveys.over.hint')}
              options={OVER.map((over) => ({ value: over.value, label: t(over.label) }))}
              isOn={(over) => over === draft.giftsOver}
              onPick={(giftsOver) => {
                onChange({ ...draft, giftsOver })
              }}
            />
          </section>
        </>
      ) : null}
    </>
  )
}

/** Сертификат у каждого заведения свой: дарит то, от чьего имени пришёл опрос. */
function Certificates({ draft, options, onChange }: StepProps): ReactElement {
  const t = useT()
  const venues = options.venues.filter((venue) => draft.venueIds.includes(venue.tenantId))

  return (
    <div className="panel__grid">
      {venues.map(({ tenantId, brandName, certificates }) => {
        const chosen = certificates.find((item) => item.id === draft.certificates[tenantId])
        const id = `survey-certificate-${tenantId}`

        return (
          <div className="field" key={tenantId}>
            <label className="field__label" htmlFor={id}>
              {venues.length === 1
                ? t('surveys.gift.certificate')
                : fill(t('surveys.gift.certificateOf'), { venue: brandName })}
            </label>
            {certificates.length === 0 ? (
              <p className="field__hint">
                {t('surveys.gift.noCertificates')}{' '}
                <Link to="/offers?tab=certificates">{t('offers.tab.certificates')}</Link>
              </p>
            ) : (
              <select
                className="field__input"
                id={id}
                value={chosen?.id ?? ''}
                onChange={(event) => {
                  onChange({
                    ...draft,
                    certificates: { ...draft.certificates, [tenantId]: event.target.value },
                  })
                }}
              >
                <option value="">{t('surveys.gift.choose')}</option>
                {certificates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            )}
            {chosen === undefined ? null : (
              <p className="field__hint">
                {chosen.cost === null
                  ? t('surveys.gift.costUnknown')
                  : fill(t('surveys.gift.cost'), { money: formatMoney(chosen.cost) })}
                {chosen.left === null
                  ? null
                  : `. ${fill(t('surveys.gift.left'), { n: chosen.left })}`}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Самая большая возможная цена. Не знаем её — так и говорим, а не рисуем ноль. */
function Cost({
  draft,
  options,
  willReceive,
}: Omit<StepProps, 'onChange'> & { readonly willReceive: number | null }): ReactElement | null {
  const t = useT()
  const tp = useTPlural()
  const limit = limitOf(draft)
  const amount = pointsOf(draft)
  const cost = maxCostOf(draft, options.venues)
  const chosen = chosenCertificates(draft, options.venues)

  if (
    limit === null ||
    (draft.giftKind === 'POINTS' ? amount === null : chosen.length < draft.venueIds.length)
  ) {
    return null
  }

  return (
    <section className="panel survey-cost">
      <h2 className="constructor__section">{t('surveys.cost.title')}</h2>
      <p className="survey-cost__big">
        {cost === null ? (
          t('surveys.cost.unknown')
        ) : (
          <>
            {t('surveys.cost.max')} <b>{formatMoney(cost)}</b>
          </>
        )}
      </p>
      <p className="survey-cost__how">
        {cost === null
          ? t('surveys.cost.unknownHint')
          : draft.giftKind === 'POINTS'
            ? `${fill(tp('surveys.cost.gifts', limit), { n: limit })} × ${fill(tp('surveys.points', (amount ?? 0) / 100), { n: formatPoints(amount ?? 0) })}. ${t('surveys.cost.pointsHow')}`
            : t('surveys.cost.certificateHow')}
      </p>
      {willReceive === null ? null : (
        <p className="survey-cost__how">
          {fill(tp('surveys.cost.guests', willReceive), { n: willReceive })}{' '}
          {limit >= willReceive
            ? t('surveys.cost.enough')
            : fill(t('surveys.cost.first'), { limit })}
        </p>
      )}
    </section>
  )
}
