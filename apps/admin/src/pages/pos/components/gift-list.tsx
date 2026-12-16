import type { PosGuestGrant } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatDate, formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import {
  generateReceiptId,
  usePosGrants,
  usePosRewards,
  useRedeemGrant,
  useRedeemReward,
} from '../hooks'
import { isNetworkFailure } from '../offline-queue'
import { Problem } from './problem'

/**
 * Что отдать гостю: подарки из его кошелька и награды за баллы. docs/02, раздел 3.8.
 *
 * ВИДНО СРАЗУ. Раньше список прятался за кнопкой, а код подарка гость диктовал —
 * кассир не знал, что гостю что-то положено, пока тот не вспомнит сам.
 *
 * ОТДЕЛЬНО ОТ ЧЕКА: денег нет, начислять не с чего. Поэтому выдача не ждёт суммы.
 *
 * КЛЮЧ ПОВТОРА ЖИВЁТ ДО ОТВЕТА СЕРВЕРА. Связь оборвалась после списания — второе
 * нажатие уйдёт с тем же ключом, и сервер вернёт первый ответ вместо второго списания.
 *
 * БЕЗ СВЯЗИ НЕ ВЫДАЁМ: кассир должен знать сейчас, отдавать или нет.
 */

/** randomUUID есть не во всех WebView планшетов — запасной путь на getRandomValues. */
const newRedemptionId = (): string => {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function GiftList({
  membershipId,
  points,
  onSpent,
}: {
  membershipId: string
  points: number
  onSpent: (balanceAfter: number) => void
}): ReactElement | null {
  const t = useT()
  const grants = usePosGrants(membershipId)
  const rewards = usePosRewards(membershipId)
  const redeemGrant = useRedeemGrant()
  const redeemReward = useRedeemReward()
  /** Ключи начатых выдач: строка → ключ. Отказ сервера ключ стирает, обрыв связи — нет. */
  const [keys, setKeys] = useState<Readonly<Record<string, string>>>({})
  const [done, setDone] = useState<string | null>(null)

  const keyFor = (row: string, make: () => string): string => {
    const key = keys[row] ?? make()
    setKeys((current) => ({ ...current, [row]: key }))
    setDone(null)
    redeemGrant.reset()
    redeemReward.reset()
    return key
  }

  const settle = (row: string, error: Error | null): void => {
    if (error === null || !isNetworkFailure(error)) {
      setKeys(({ [row]: _used, ...rest }) => rest)
    }
  }

  const giveGrant = (grant: PosGuestGrant): void => {
    redeemGrant.mutate(
      { code: grant.code, receiptId: keyFor(grant.grantId, generateReceiptId) },
      {
        onSuccess: (result) => {
          setDone(`${t('pos.redeem.give')} ${result.title ?? t('pos.redeem.untitled')}`)
        },
        onSettled: (_result, error) => {
          settle(grant.grantId, error)
        },
      },
    )
  }

  const giveReward = (itemId: string): void => {
    redeemReward.mutate(
      { membershipId, itemId, redemptionId: keyFor(itemId, newRedemptionId) },
      {
        onSuccess: (result) => {
          setDone(
            fill(t('pos.rewards.done'), {
              name: result.itemName,
              spent: formatPoints(result.pointsSpent),
              balance: formatPoints(result.balanceAfter),
            }),
          )
          onSpent(result.balanceAfter)
        },
        onSettled: (_result, error) => {
          settle(itemId, error)
        },
      },
    )
  }

  const busy = redeemGrant.isPending || redeemReward.isPending
  const error = redeemGrant.error ?? redeemReward.error
  const gifts = grants.data?.items ?? []
  // Доступные — первыми: до «не хватает» руки у кассира доходят в последнюю очередь.
  const items = [...(rewards.data?.items ?? [])].sort(
    (left, right) => Number(right.affordable) - Number(left.affordable),
  )

  if (gifts.length === 0 && items.length === 0 && done === null) {
    return null
  }

  return (
    <section className="gifts" aria-labelledby="gifts-title">
      <h2 className="till-label" id="gifts-title">
        {t('pos.gifts.title')}
      </h2>

      {done === null ? null : (
        <p className="gifts__done" role="status">
          {done}
        </p>
      )}
      {error === null ? null : (
        <Problem title={t('pos.gifts.failed')}>
          {isNetworkFailure(error) ? t('pos.rewards.offline') : error.message}
        </Problem>
      )}

      <ul className="gifts__list">
        {gifts.map((grant) => (
          <li
            className={grant.availableNow ? 'till-gift' : 'till-gift till-gift--off'}
            key={grant.grantId}
          >
            <span className="till-gift__text">
              <b>{grant.title ?? t('pos.offers.untitled')}</b>
              <small>
                {grant.availableNow
                  ? fill(t('pos.gifts.until'), { date: formatDate(grant.expiresAt) })
                  : t('pos.gifts.notNow')}
              </small>
            </span>
            {grant.availableNow ? (
              <button
                className="till-gift__give"
                type="button"
                disabled={busy}
                onClick={() => {
                  giveGrant(grant)
                }}
              >
                {t('pos.rewards.give')}
              </button>
            ) : null}
          </li>
        ))}
        {items.map((item) => (
          <li className={item.affordable ? 'till-gift' : 'till-gift till-gift--off'} key={item.id}>
            <span className="till-gift__text">
              <b>{item.name}</b>
              <small>
                {item.affordable
                  ? fill(t('pos.gifts.price'), { points: formatPoints(item.pointsPrice) })
                  : fill(t('pos.gifts.short'), {
                      points: formatPoints(Math.max(0, item.pointsPrice - points)),
                    })}
              </small>
            </span>
            {item.affordable ? (
              <button
                className="till-gift__give"
                type="button"
                disabled={busy}
                onClick={() => {
                  giveReward(item.id)
                }}
              >
                {t('pos.rewards.give')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
