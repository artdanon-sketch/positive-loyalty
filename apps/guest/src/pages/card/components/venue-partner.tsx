import { useState } from 'react'
import type { ReactElement } from 'react'

import { formatBaht } from '../../../shared/format/baht'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { insideTelegram, telegramShare } from '../../../shared/telegram/mini-app'
import { useGuestPartner } from '../hooks'

/**
 * «Я партнёр» — блогер видит свою ссылку, гостей и деньги. docs/02, раздел 2.15.
 *
 * Появляется только у заведения, где гость — блогер (кошелёк `partner`, решает
 * сервер). Цифры — те же, что у владельца в бэк-офисе и в POSik: начислено,
 * на выдержке, к выплате, выплачено.
 *
 * Ссылка — его личный источник: друг по ней вступает и становится гостем блогера.
 * Промокод — для тех, кто заказывает на сайте или называет его на кассе.
 */
export function VenuePartner({ tenantId }: { tenantId: string }): ReactElement {
  const t = useT()
  const format = useFormat()
  const partner = useGuestPartner(tenantId, true)
  const [copied, setCopied] = useState(false)

  if (partner.isPending) {
    return (
      <section className="venue__invite" aria-label={t('partner.title')}>
        <p className="venue__inviteHint" role="status">
          {t('partner.loading')}
        </p>
      </section>
    )
  }

  if (partner.isError) {
    return (
      <section className="venue__invite" aria-label={t('partner.title')}>
        <p className="venue__inviteHint venue__inviteHint--error" role="alert">
          {t('partner.error')}{' '}
          <button
            className="venue__inviteLink"
            type="button"
            onClick={() => {
              void partner.refetch()
            }}
          >
            {t('invite.retry')}
          </button>
        </p>
      </section>
    )
  }

  const data = partner.data
  const { totals } = data
  const systemShare = 'share' in navigator
  const canShare = insideTelegram() || systemShare

  const share = async (): Promise<void> => {
    if (data.joinUrl === '') {
      return
    }

    if (insideTelegram() && telegramShare(data.joinUrl, '')) {
      return
    }

    if (systemShare) {
      try {
        await navigator.share({ url: data.joinUrl })
      } catch {
        // Закрыл окно — не ошибка.
      }
      return
    }

    try {
      await navigator.clipboard.writeText(data.joinUrl)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const terms = [
    t('partner.terms.pct').replace('{pct}', format.percent(data.pct)),
    ...(data.firstOrderFixed > 0
      ? [t('partner.terms.fixed').replace('{amount}', formatBaht(data.firstOrderFixed))]
      : []),
    data.months === null
      ? t('partner.terms.forever')
      : t('partner.terms.months').replace('{months}', String(data.months)),
    t(data.payout === 'points' ? 'partner.terms.points' : 'partner.terms.money'),
  ].join(' · ')

  const linkId = `partner-link-${tenantId}`

  return (
    <section className="venue__invite" aria-labelledby={`partner-title-${tenantId}`}>
      <h3 className="venue__earnTitle" id={`partner-title-${tenantId}`}>
        {t('partner.title')}
      </h3>
      {data.isActive ? null : <p className="venue__inviteHint">{t('partner.off')}</p>}
      <p className="venue__inviteCode">{t('partner.code').replace('{code}', data.promoCode)}</p>
      <p className="venue__inviteHint">{terms}</p>

      <div className="venue__earnHero">
        <span className="venue__earnLabel">{t('partner.due')}</span>
        <span className="venue__earnValue">{formatBaht(totals.due)}</span>
        {/* Выдержки нет или на ней пусто — строки нет: «0,00 ฿ — 0 дн.» только путает. */}
        {totals.holding > 0 ? (
          <span className="venue__earnSub">
            {t('partner.holding')
              .replace('{amount}', formatBaht(totals.holding))
              .replace('{days}', String(data.holdDays))}
          </span>
        ) : null}
        <span className="venue__earnSub">
          {t('partner.accrued')
            .replace('{amount}', formatBaht(totals.accrued))
            .replace('{paid}', formatBaht(totals.paid))}
        </span>
      </div>
      <p className="venue__inviteHint">
        {t('partner.stats')
          .replace('{guests}', String(totals.guests))
          .replace('{orders}', String(totals.orders))}
      </p>

      {data.joinUrl === '' ? null : (
        <>
          <label className="venue__inviteLabel" htmlFor={linkId}>
            {t('partner.link')}
          </label>
          <input
            id={linkId}
            className="venue__inviteUrl"
            type="text"
            readOnly
            value={data.joinUrl}
            onFocus={(event) => {
              event.target.select()
            }}
          />
          <div className="venue__inviteActions">
            <button
              className="venue__inviteShare"
              type="button"
              onClick={() => {
                void share()
              }}
            >
              {canShare ? t('invite.share') : t('invite.copy')}
            </button>
            {copied ? (
              <span className="venue__inviteHint" role="status">
                {t('invite.copied')}
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  )
}
