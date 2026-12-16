import { useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { renderSpecial } from '@positive/contracts'
import type { AdminOfferCard, OfferVenues } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { formatBaht } from '../../shared/format/format'
import { useLocale, useT } from '../../shared/i18n'
import { useCreateOffer } from '../offer-new/hooks'
import { SpecialForm } from './components/special-form'
import { SpecialPreview } from './components/special-preview'
import { likeSpecial, newSpecial, specialOffer } from './draft'
import type { SpecialDraft } from './draft'
import { useOfferVenues } from './hooks'
import { previewContext } from './words'

/**
 * «Спецпредложение» — настройка одним экраном. docs/02, раздел 5.3.1 · макет утверждён
 * владельцем 16.12.2026. Отдельно от конструктора акций: там шаблон, условия, проверка и
 * кэшбэк, здесь одна мысль «купил на ฿800 — завтра скидка ฿150», и она видна фразой сверху.
 */
export function OfferSpecialPage(): ReactElement {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'

  return (
    <section className="page">
      <header className="page__head">
        <Link className="constructor__back" to="/offers">
          ← {t('offerNew.back')}
        </Link>
        <h1 className="page__title">{t('special.title')}</h1>
        <p className="page__subtitle">{t('special.subtitle')}</p>
      </header>

      {isOwner ? (
        <Venues />
      ) : (
        <div className="state">
          <p className="state__title">{t('offerNew.ownerOnly')}</p>
        </div>
      )}
    </section>
  )
}

/** Заведения — до формы: от них зависят и первые значения, и блюда. */
function Venues(): ReactElement {
  const t = useT()
  const venues = useOfferVenues()

  if (venues.isPending) {
    return (
      <div className="state" role="status">
        <p className="state__title">{t('common.loading')}</p>
      </div>
    )
  }

  if (venues.isError) {
    return (
      <div className="state state--error" role="alert">
        <p className="state__title">{t('common.error.title')}</p>
        <p className="state__hint">{venues.error.message}</p>
        <button
          className="button button--primary"
          type="button"
          onClick={() => {
            void venues.refetch()
          }}
        >
          {t('common.retry')}
        </button>
      </div>
    )
  }

  return <Editor venues={venues.data.items} />
}

function Editor({ venues }: { venues: OfferVenues['items'] }): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const lang = useLocale() === 'ru' ? 'ru' : 'en'
  const create = useCreateOffer()
  const like = (useLocation().state as { like?: AdminOfferCard } | null)?.like
  const [draft, setDraft] = useState<SpecialDraft>(() => {
    const here = venues.find((venue) => venue.current)?.tenantId ?? ''
    const copy = like === undefined ? null : likeSpecial(like, here, venues)

    return copy ?? newSpecial(here, t('special.defaultTitle'))
  })

  const checked = specialOffer(draft, venues, 'NOW')
  const offer = checked.ok ? checked.offer : null
  const context = offer === null ? null : previewContext(offer, draft, venues, lang, new Date())
  const saving = create.isPending ? create.variables.launch : null

  const save = (launch: 'NOW' | 'DRAFT'): void => {
    if (offer === null || create.isPending) {
      return
    }
    create.mutate(
      { ...offer, launch },
      {
        onSuccess: () => {
          void navigate('/offers')
        },
      },
    )
  }

  const summary = (): string => {
    if (context === null || offer === null) {
      return ''
    }
    const start = t(
      context.validIn === undefined ? 'special.summary.same' : 'special.summary.cross',
    )
    const min = context.reward.use.minCheck == null ? '.' : t('special.summary.min')

    return renderSpecial(
      fill(start, { paid: formatBaht(offer.limits.minCheck ?? 0) }) + min,
      context,
    )
  }

  return (
    <>
      {context === null ? null : <p className="special-summary">{summary()}</p>}

      <div className="constructor">
        <div className="constructor__main">
          <SpecialForm draft={draft} venues={venues} onChange={setDraft} />

          {checked.ok ? null : (
            <p className="field__hint field__hint--error" role="status">
              {t(`special.problem.${checked.problem}`)}
            </p>
          )}
          {create.isError ? (
            <p className="state__hint state__hint--error" role="alert">
              {create.error.message}
            </p>
          ) : null}

          <div className="panel__actions">
            <button
              className="button"
              type="button"
              disabled={offer === null || create.isPending}
              onClick={() => {
                save('DRAFT')
              }}
            >
              {saving === 'DRAFT' ? t('common.saving') : t('special.saveDraft')}
            </button>
            <button
              className="button button--primary"
              type="button"
              disabled={offer === null || create.isPending}
              onClick={() => {
                save('NOW')
              }}
            >
              {saving === 'NOW' ? t('common.saving') : t('special.launch')}
            </button>
          </div>
        </div>

        <SpecialPreview offer={offer} context={context} />
      </div>
    </>
  )
}
