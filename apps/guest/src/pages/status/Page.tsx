import type { ReactElement } from 'react'
import {
  CARD_INK,
  inkOn,
  type VenuePage,
  type VenueTier,
  type WalletMembership,
} from '@positive/contracts'
import { Link, Navigate } from 'react-router-dom'

import { Bar } from '../../shared/bar'
import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { CardLoading } from '../card/components/card-loading'
import { Rates } from '../card/components/venue-card'
import { useSelectedVenue, useVenuePage, useWallet } from '../card/hooks'
import { tierWays } from '../card/tier-ways'
import { toneStyle, venueTone } from '../card/venue-tone'
import { hasPoints } from '../../shared/venue/visits'

/**
 * «Мой статус» и все статусы заведения (макет 4, владелец 16.12.2026). docs/02, раздел 2.16.
 *
 * ПРОЦЕНТЫ И УСЛОВИЯ — ИЗ НАСТРОЕК ЗАВЕДЕНИЯ, ничего своего. Условия — «любое из», поэтому
 * между ними «или». Скрытого статуса в лестнице нет: его дарит владелец лично.
 */
export function Page(): ReactElement {
  const wallet = useWallet()
  const trouble = useTrouble(wallet)
  const [selected] = useSelectedVenue(wallet.data?.memberships ?? [])

  if (wallet.data === undefined) {
    return (
      <main className="card screen">
        {trouble === null ? (
          <CardLoading />
        ) : (
          <Trouble
            error={trouble}
            onRetry={() => {
              void wallet.refetch()
            }}
          />
        )}
      </main>
    )
  }

  // Открыли адрес без единого заведения или там, где баллов нет, — показывать нечего.
  return selected === null || !hasPoints(selected) ? (
    <Navigate to="/" replace />
  ) : (
    <Status membership={selected} />
  )
}

function Status({ membership }: { membership: WalletMembership }): ReactElement {
  const t = useT()
  const query = useVenuePage(membership.tenantId)
  const trouble = useTrouble(query)
  const page = query.data
  const color = query.face?.brand.color ?? null

  return (
    <main className="card screen status">
      <div
        className="status__head"
        data-brand={color === null ? undefined : ''}
        data-ink={color === null ? undefined : inkOn(color, CARD_INK)}
        style={{
          ...toneStyle(venueTone(membership.tenantId)),
          ...(color === null ? {} : { '--brand': color }),
        }}
      >
        <ScreenHead title={t('status.title').replace('{venue}', membership.brandName)} back />
        <p className="status__name">
          {membership.tier === null ? t('status.none') : `★ ${membership.tier.name}`}
        </p>
        {page === undefined ? null : <Rates page={page} />}
      </div>

      {trouble !== null ? (
        <Trouble
          error={trouble}
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : page === undefined ? (
        <CardLoading />
      ) : (
        <>
          <Next membership={membership} page={page} />
          {page.tiers.length === 0 ? null : (
            <section className="status__all" aria-labelledby="status-all">
              <h2 className="card__sectionTitle" id="status-all">
                {t('status.all')}
              </h2>
              <ol className="steps">
                {page.tiers.map((tier) => (
                  <Step
                    key={tier.name}
                    mode={page.mode}
                    pays={page.tiers.some(({ redeemRate }) => redeemRate > 0)}
                    tier={tier}
                  />
                ))}
              </ol>
            </section>
          )}
        </>
      )}

      <Link className="order-main" to="/history">
        {t('status.history')}
      </Link>
    </main>
  )
}

function Next({
  membership: { nextTier },
  page,
}: {
  membership: WalletMembership
  page: VenuePage
}): ReactElement | null {
  const t = useT()
  const format = useFormat()

  if (nextTier === null) {
    return null
  }

  const title = t('status.until').replace('{name}', nextTier.name)
  const next = page.tiers.find((tier) => tier.state === 'NEXT')

  return (
    <section className="status__next" aria-labelledby="status-next">
      <h2 className="status__nextTitle" id="status-next">
        {title}
      </h2>
      <p>{tierWays(nextTier, t, format)}</p>
      {page.progress === null ? null : <Bar label={title} share={page.progress} />}
      {next === undefined || next.earnRate <= page.earnRate ? null : (
        <p className="status__better">
          {t(page.mode === 'DISCOUNT' ? 'status.betterDiscount' : 'status.better')
            .replace('{next}', format.percent(next.earnRate))
            .replace('{now}', format.percent(page.earnRate))}
        </p>
      )}
    </section>
  )
}

function Step({
  tier,
  mode,
  pays,
}: {
  tier: VenueTier
  mode: VenuePage['mode']
  /** В заведении можно платить баллами — есть что показать в этом столбце. */
  pays: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const conditions = [
    tier.spentOver === null
      ? null
      : t('status.spent').replace('{amount}', format.bahtShort(tier.spentOver)),
    tier.visitsOver === null
      ? null
      : t('status.visits').replace('{n}', String(tier.visitsOver + 1)),
    tier.friendsOver === null
      ? null
      : t('status.friends').replace('{n}', String(tier.friendsOver + 1)),
  ].filter((condition) => condition !== null)

  return (
    <li
      className={`step step--${tier.state.toLowerCase()}`}
      aria-current={tier.state === 'CURRENT' ? 'step' : undefined}
    >
      <span className="step__mark" aria-hidden="true">
        {tier.state === 'DONE' ? '✓' : tier.state === 'CURRENT' ? '★' : ''}
      </span>
      <span className="step__text">
        <b>
          {tier.name}
          {tier.state === 'CURRENT' || tier.state === 'NEXT' ? (
            <span className="step__tag">
              {t(tier.state === 'CURRENT' ? 'status.here' : 'status.next')}
            </span>
          ) : null}
        </b>
        <small>
          {conditions.length === 0 ? t('status.start') : conditions.join(` ${t('card.tier.or')} `)}
        </small>
      </span>
      <span className="step__rate">
        <b data-numeric="">{format.percent(tier.earnRate)}%</b>
        <small>{t(mode === 'DISCOUNT' ? 'rates.discount' : 'status.back')}</small>
      </span>
      {!pays ? null : (
        <span className="step__rate">
          <b data-numeric="">{format.percent(tier.redeemRate)}%</b>
          <small>{t('status.pay')}</small>
        </span>
      )}
    </li>
  )
}
