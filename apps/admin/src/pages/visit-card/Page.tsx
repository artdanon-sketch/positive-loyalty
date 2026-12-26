import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { visitOptionWords, visitText } from '@positive/contracts'
import type { AdminVisitCard, VisitCardSettings, VisitService } from '@positive/contracts'

import { SectionTabs } from '../../app/section-tabs'
import { useAuth } from '../../shared/auth/auth-context'
import { formatBaht } from '../../shared/format/format'
import { useLocale, useT } from '../../shared/i18n'
import { Activity } from './components/activity'
import { ServiceForm } from './components/service-form'
import { useAdminVisitCard, useSaveVisitCard } from './hooks'

/**
 * Экран «Карточка посещений». docs/03 · docs/02, раздел 3.13.
 *
 * Сверху — что происходит (кто копит, отметки, подарки), ниже — правила и услуги: их меняет
 * только владелец. Заведение, где карточку не включали, вкладки не видит, но по адресу
 * `/visit-card` открывает этот же экран и включает её.
 */

const DEFAULTS: VisitCardSettings = {
  isActive: true,
  needed: 9,
  countBy: 'OPTION',
  withPoints: true,
}

export function VisitCardPage(): ReactElement {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const query = useAdminVisitCard()

  return (
    <section className="page">
      <header className="page__head">
        <h1 className="page__title">{t('visitCard.title')}</h1>
        <p className="page__subtitle">{t('visitCard.subtitle')}</p>
      </header>

      <SectionTabs section="offers" />

      {query.isPending ? (
        <div className="state" role="status">
          <p className="state__title">{t('common.loading')}</p>
        </div>
      ) : query.isError ? (
        <div className="state state--error" role="alert">
          <p className="state__title">{t('common.error.title')}</p>
          <p className="state__hint">{query.error.message}</p>
          <button
            className="button button--primary"
            type="button"
            onClick={() => void query.refetch()}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <>
          {query.data.card === null ? null : <Activity />}
          {isOwner ? (
            <>
              <Rules saved={query.data.card} />
              <Services services={query.data.services} />
            </>
          ) : null}
        </>
      )}
    </section>
  )
}

function Rules({ saved }: { saved: AdminVisitCard['card'] }): ReactElement {
  const t = useT()
  const save = useSaveVisitCard()
  const [draft, setDraft] = useState(saved ?? DEFAULTS)
  const [needed, setNeeded] = useState(String(draft.needed))
  const count = Number(needed)
  const wrong = !Number.isInteger(count) || count < 2 || count > 50

  const change = (patch: Partial<VisitCardSettings>): void => {
    save.reset()
    setDraft({ ...draft, ...patch })
  }

  return (
    <form
      className="panel"
      aria-labelledby="visit-rules"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (!wrong) {
          save.mutate({ ...draft, needed: count })
        }
      }}
    >
      <h2 className="panel__title" id="visit-rules">
        {t('visitCard.settings')}
      </h2>

      <label className="field">
        <span className="field__label">{t('visitCard.needed')}</span>
        <input
          className="field__input field__input--compact"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={needed}
          onChange={(event) => {
            save.reset()
            setNeeded(event.target.value)
          }}
        />
        {wrong ? (
          <span className="field__hint field__hint--error">{t('visitCard.neededWrong')}</span>
        ) : null}
      </label>

      <label className="field">
        <span className="field__label">{t('visitCard.countBy')}</span>
        <select
          className="field__input"
          value={draft.countBy}
          onChange={(event) => {
            change({ countBy: event.target.value === 'SERVICE' ? 'SERVICE' : 'OPTION' })
          }}
        >
          <option value="OPTION">{t('visitCard.countBy.OPTION')}</option>
          <option value="SERVICE">{t('visitCard.countBy.SERVICE')}</option>
        </select>
        <span className="field__hint">{t('visitCard.tie')}</span>
      </label>

      <label className="field field--check">
        <input
          type="checkbox"
          checked={draft.isActive}
          onChange={(event) => {
            change({ isActive: event.target.checked })
          }}
        />
        <span>
          {t('visitCard.active')}
          <span className="field__hint">{t('visitCard.active.hint')}</span>
        </span>
      </label>

      <label className="field field--check">
        <input
          type="checkbox"
          checked={draft.withPoints}
          onChange={(event) => {
            change({ withPoints: event.target.checked })
          }}
        />
        <span>
          {t('visitCard.withPoints')}
          <span className="field__hint">{t('visitCard.withPoints.hint')}</span>
        </span>
      </label>

      <div className="panel__actions">
        <button className="button button--primary" type="submit" disabled={wrong || save.isPending}>
          {save.isPending ? t('common.saving') : t('visitCard.save')}
        </button>
        {save.isSuccess ? (
          <span className="state__hint state__hint--ok" role="status">
            {t('visitCard.saved')}
          </span>
        ) : null}
      </div>
      {save.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {save.error.message}
        </p>
      ) : null}
    </form>
  )
}

function Services({ services }: { services: readonly VisitService[] }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState<VisitService | 'new' | null>(null)

  if (open !== null) {
    return (
      <ServiceForm
        key={open === 'new' ? 'new' : open.id}
        service={open === 'new' ? null : open}
        nextOrder={Math.min(9999, Math.max(0, ...services.map((row) => row.sortOrder)) + 1)}
        sections={services.map((row) => row.section)}
        onClose={() => {
          setOpen(null)
        }}
      />
    )
  }

  return (
    <section className="panel" aria-labelledby="visit-services">
      <h2 className="panel__title" id="visit-services">
        {t('visitCard.services')}
      </h2>

      {services.length === 0 ? (
        <p className="state__hint">{t('visitCard.services.empty')}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('visitCard.field.name')}</th>
                <th>{t('visitCard.field.options')}</th>
                <th>{t('visitCard.col.state')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {services.map((service) => (
                <tr
                  key={service.id}
                  className={service.isActive ? undefined : 'data-table__row--muted'}
                >
                  <td>
                    {visitText(service.name, locale)}
                    <span className="data-table__sub">{visitText(service.section, locale)}</span>
                  </td>
                  <td>
                    {service.options
                      .map((option) =>
                        `${visitOptionWords(option, locale)} — ${formatBaht(option.price)}`.replace(
                          /^ — /,
                          '',
                        ),
                      )
                      .join('; ')}
                  </td>
                  <td>
                    <span
                      className={`chip ${service.isActive && service.counts ? 'chip--good' : 'chip--muted'}`}
                    >
                      {t(
                        !service.isActive
                          ? 'visitCard.service.off'
                          : service.counts
                            ? 'visitCard.service.counts'
                            : 'visitCard.service.notCounts',
                      )}
                    </span>
                  </td>
                  <td>
                    <button
                      className="button"
                      type="button"
                      aria-label={`${t('visitCard.service.edit')}: ${visitText(service.name, locale)}`}
                      onClick={() => {
                        setOpen(service)
                      }}
                    >
                      {t('visitCard.service.edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <button
        className="button button--primary"
        type="button"
        onClick={() => {
          setOpen('new')
        }}
      >
        {t('visitCard.service.add')}
      </button>
    </section>
  )
}
