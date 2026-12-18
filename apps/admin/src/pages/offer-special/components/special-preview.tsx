import type { ReactElement } from 'react'
import { offerTitle, specialIssuedText, specialOfferTexts, specialTerms } from '@positive/contracts'
import type { CreateOfferInput, SpecialContext } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatBaht } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useSimulateOffer } from '../../offer-new/hooks'

/** Справа: что придёт в Telegram, какая карточка будет в приложении и прогноз за 30 дней. */
export function SpecialPreview({
  offer,
  context,
}: {
  offer: CreateOfferInput | null
  /** null — условия ещё не заполнены. */
  context: SpecialContext | null
}): ReactElement {
  const t = useT()

  return (
    <aside className="constructor__preview">
      <section>
        <h2 className="constructor__section">{t('special.preview.telegram')}</h2>
        <div className="special-chat">
          <p className="special-chat__text">
            {context === null ? t('special.preview.empty') : specialIssuedText(context)}
          </p>
          <span className="special-chat__button">{t('special.preview.open')}</span>
        </div>
      </section>

      {context === null ? null : (
        <section>
          <h2 className="constructor__section">{t('special.preview.app')}</h2>
          <div className="special-card">
            <span className="special-card__venue">{context.validIn ?? context.venue}</span>
            <b className="special-card__title">
              {offerTitle(specialOfferTexts('', context.reward), context.lang)}
            </b>
            <span>{specialTerms(context)}</span>
          </div>
        </section>
      )}

      {/* key — новые условия, новый прогноз: цифры прежних под новыми были бы неправдой. */}
      {offer === null ? null : <Forecast key={JSON.stringify(offer)} offer={offer} />}
    </aside>
  )
}

/** Прогноз на истории открытого заведения — по кнопке: он гоняет месяц чеков через движок. */
function Forecast({ offer }: { offer: CreateOfferInput }): ReactElement {
  const t = useT()
  const simulate = useSimulateOffer()
  const result = simulate.data

  return (
    <section className="panel">
      <h2 className="constructor__section">{t('special.forecast.title')}</h2>
      {result === undefined ? null : result.insufficientData ? (
        <p className="field__hint">{result.reason}</p>
      ) : (
        <p className="special-forecast">
          {fill(t('special.forecast.guests'), { n: result.guests, grants: result.grants ?? 0 })}{' '}
          {result.cost === null
            ? null
            : fill(t('special.forecast.cost'), { amount: formatBaht(result.cost) })}
        </p>
      )}
      {simulate.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {simulate.error.message}
        </p>
      ) : null}
      {result === undefined ? (
        <button
          className="button"
          type="button"
          disabled={simulate.isPending}
          onClick={() => {
            const { type, audience, schedule, limits, reward } = offer
            simulate.mutate({ type, audience, schedule, limits, reward })
          }}
        >
          {simulate.isPending ? t('offerNew.forecast.running') : t('offerNew.forecast.run')}
        </button>
      ) : null}
    </section>
  )
}
