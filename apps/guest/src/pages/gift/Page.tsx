import type { ReactElement } from 'react'
import type { GuestCatalogItem } from '@positive/contracts'
import { Navigate, useParams } from 'react-router-dom'

import { Bar } from '../../shared/bar'
import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { CardLoading } from '../card/components/card-loading'
import { CodeSheet } from '../card/components/code-sheet'
import { GiftArt } from '../card/components/gift-art'
import { GiftTiles } from '../card/components/gift-tiles'
import { useGuestCatalog, useWallet } from '../card/hooks'
import { venueGifts } from '../card/nearest-gift'

/**
 * Подарок за баллы. Владелец 16.12.2026: «Блок ближайший подарок хочется тынкуть, но
 * неактивна». docs/02, раздел 2.13.
 *
 * ЧТО ЭТО, СКОЛЬКО СТОИТ, СКОЛЬКО НЕ ХВАТАЕТ И ЧТО ДЕЛАТЬ ДАЛЬШЕ. Списывает касса, поэтому
 * кнопка одна — «Показать код»: она полезна и тем, кому ещё не хватает, — баллы копятся по
 * тому же коду.
 */
export function Page(): ReactElement {
  const { id } = useParams()
  const catalog = useGuestCatalog()
  const trouble = useTrouble(catalog)
  const gift = catalog.data?.items.find((item) => item.id === id)

  if (catalog.data === undefined) {
    return (
      <main className="card screen">
        {trouble === null ? (
          <CardLoading />
        ) : (
          <Trouble
            error={trouble}
            onRetry={() => {
              void catalog.refetch()
            }}
          />
        )}
      </main>
    )
  }

  // Заведение убрало подарок, пока гость шёл по старой ссылке.
  return gift === undefined ? (
    <Navigate to="/" replace />
  ) : (
    <Gift key={gift.id} gift={gift} all={catalog.data.items} />
  )
}

function Gift({
  gift,
  all,
}: {
  gift: GuestCatalogItem
  all: readonly GuestCatalogItem[]
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const wallet = useWallet()
  const points =
    wallet.data?.memberships.find((member) => member.tenantId === gift.tenantId)?.points ?? 0
  const left = Math.max(0, gift.pointsPrice - points)
  const others = venueGifts(all, gift.tenantId).filter((item) => item.id !== gift.id)

  return (
    <main className="card screen">
      <ScreenHead title={gift.venue} back />

      <section className="gift" aria-labelledby="gift-name">
        <GiftArt gift={gift} large />
        <h2 className="gift__name" id="gift-name">
          {gift.name}
        </h2>
        {gift.description.trim() === '' ? null : <p className="gift__about">{gift.description}</p>}
        <p className="gift__price" data-numeric="">
          {format.points(gift.pointsPrice)}
        </p>
        {wallet.data === undefined ? null : (
          <>
            <Bar done={gift.affordable} label={gift.name} share={points / gift.pointsPrice} />
            <p className="gift__left">
              {gift.affordable
                ? t('gift.take')
                : t('gift.short')
                    .replace('{points}', format.points(points))
                    .replace('{left}', format.points(left))}
            </p>
          </>
        )}
      </section>

      <CodeSheet venueId={gift.tenantId} />

      {others.length === 0 ? null : (
        <section className="rewards" aria-labelledby="gift-others">
          <h2 className="card__sectionTitle" id="gift-others">
            {t('gift.others')}
          </h2>
          <GiftTiles grid items={others} points={points} />
        </section>
      )}
    </main>
  )
}
