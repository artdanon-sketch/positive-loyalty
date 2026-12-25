import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { useT } from '../../../shared/i18n/i18n-context'
import { useJoinFromList, useWallet, WALLET_QUERY_KEY } from '../hooks'
import { timeLeft } from '../special-offers'
import type { SpecialVoucher } from '../special-offers'
import { OfferCodeButton } from './code-sheet'

/**
 * Карточка спецпредложения: «Скидка ฿150 · на чек от ฿500, до 18 декабря» с обратным отсчётом.
 * docs/02, раздел 5.3.1 · макет утверждён владельцем 16.12.2026.
 *
 * КОД — КАРТЫ, А НЕ СКИДКИ: кассир находит гостя по карте и видит предложение сам.
 *
 * ВТОРОЕ ЗАВЕДЕНИЕ. «Купил в Kefir — скидка в ThaiNuki» гость видит до вступления. Карта
 * сработает там и без него (касса заведёт участие), но вступить можно сразу — отсюда.
 */
export function SpecialOffer({
  voucher,
  tenantId,
}: {
  voucher: SpecialVoucher
  /** Страница какого заведения открыта; null — общий список «Подарки». */
  tenantId: string | null
}): ReactElement | null {
  const t = useT()
  const wallet = useWallet()
  const passed = usePassed(wallet.dataUpdatedAt)
  const queryClient = useQueryClient()

  const { special } = voucher
  const startsIn = special.startsInSec - passed
  const endsIn = special.endsInSec - passed
  const over = endsIn <= 0

  // Срок вышел на глазах — перечитать кошелёк: сервер уберёт предложение сам.
  useEffect(() => {
    if (over) {
      void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
    }
  }, [over, queryClient])

  if (over) {
    return null
  }
  const waiting = startsIn > 0
  const member = wallet.data?.memberships.some((item) => item.tenantId === voucher.tenantId)

  return (
    <section
      className={waiting ? 'offer offer--waiting' : 'offer'}
      aria-labelledby={`offer-${voucher.grantId}`}
    >
      <p className="offer__top">
        <span>{voucher.tenantId === tenantId ? t('offer.forYou') : voucher.venue}</span>
        <span className="offer__time" data-numeric="">
          {t(waiting ? 'offer.startsIn' : 'offer.endsIn').replace(
            '{time}',
            timeLeft(waiting ? startsIn : endsIn, t),
          )}
        </span>
      </p>
      <h2 className="offer__title" id={`offer-${voucher.grantId}`}>
        {voucher.title ?? t('card.vouchers.noTitle')}
      </h2>
      <p className="offer__terms">{special.terms}</p>
      {waiting && member !== false ? null : (
        <div className="offer__actions">
          {waiting ? null : (
            <OfferCodeButton name={`offer-${voucher.grantId}`} venueId={voucher.tenantId} />
          )}
          {member === false ? <Join tenantId={voucher.tenantId} venue={voucher.venue} /> : null}
        </div>
      )}
    </section>
  )
}

function Join({ tenantId, venue }: { tenantId: string; venue: string }): ReactElement {
  const t = useT()
  const join = useJoinFromList()

  return (
    <>
      <button
        className="offer__button offer__button--join"
        type="button"
        aria-label={t('offer.join').replace('{venue}', venue)}
        disabled={join.isPending}
        onClick={() => {
          join.mutate(tenantId)
        }}
      >
        {join.isPending ? t('venues.joining') : t('venues.join')}
      </button>
      {/* Заведение может не быть в общем списке: предложение от этого не пропадает. */}
      {join.isError ? (
        <span className="offer__note" role="status">
          {t('offer.joinAtTill')}
        </span>
      ) : null}
    </>
  )
}

/** Сколько секунд прошло с ответа сервера. Раз в полминуты: отсчёт — в минутах. */
function usePassed(since: number): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 30_000)

    return () => {
      clearInterval(timer)
    }
  }, [])

  return since === 0 ? 0 : Math.max(0, Math.floor((now - since) / 1000))
}
