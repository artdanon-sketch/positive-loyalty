import type { ReactElement } from 'react'

import { Trouble } from '../../shared/errors/trouble'
import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { GiftClaim } from './components/gift-claim'
import { PromoCodeCard } from './components/promo-code-card'
import { PromoCodeForm } from './components/promo-code-form'
import { isLive, usePromoCodes } from './hooks'

/**
 * «Мои промокоды»: ввод кода, действующие, ниже — использованные и просроченные. docs/02, раздел 2.19.
 *
 * Поле ввода — сверху: открытая клавиатура закрывает низ экрана, и ответ «такого кода нет»
 * внизу страницы гость бы не увидел.
 */
export function Page(): ReactElement {
  const t = useT()
  const codes = usePromoCodes()
  const items = codes.data?.items ?? []
  const live = items.filter(isLive)
  const past = items.filter((item) => !isLive(item))

  return (
    <main className="card screen">
      <ScreenHead title={t('promoCodes.title')} back />
      <PromoCodeForm />
      <GiftClaim />

      {codes.isError ? (
        <Trouble
          error={codes.error}
          onRetry={() => {
            void codes.refetch()
          }}
        />
      ) : codes.data === undefined ? null : live.length > 0 ? (
        <ul className="voucher-list" aria-label={t('promoCodes.live')}>
          {live.map((item) => (
            <PromoCodeCard key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="scan__note">
          {t(codes.data.state === 'down' ? 'promoCodes.down' : 'promoCodes.empty')}
        </p>
      )}

      {past.length > 0 ? (
        <details className="promo-past">
          <summary className="promo-past__title">
            {t('promoCodes.past')} · {past.length}
          </summary>
          <ul className="voucher-list">
            {past.map((item) => (
              <PromoCodeCard key={item.id} item={item} />
            ))}
          </ul>
        </details>
      ) : null}
    </main>
  )
}
