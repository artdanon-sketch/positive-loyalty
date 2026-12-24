import type { ReactElement, ReactNode } from 'react'
import type { VenuePage, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { VenueFace } from '../../../shared/venue/venue-face'
import { mapUrl } from '../../venues/venue-filter'

/**
 * Верх главной — фото заведения во всю ширину (вид «Витрина», владелец 25.12.2026). Поверх
 * него — выбор заведения, сканер и колокольчик; карта с кодом наезжает листом снизу.
 *
 * НАЗВАНИЕ ВИДНО ОДИН РАЗ: в выбранном чипе или в самой шапке, когда фото нет. Заведение одно
 * и с фото — чипа нет, и название стоит на листе. Читалке экрана заголовок остаётся всегда.
 */
export function VenueTop({
  membership,
  page,
  children,
}: {
  membership: WalletMembership
  page: VenuePage | undefined
  children: ReactNode
}): ReactElement {
  const { tenantId, brandName } = membership

  return (
    <header className="venue-top">
      <VenueFace
        className="venue-top__face"
        brand={page?.brand}
        name={brandName}
        tenantId={tenantId}
      >
        <div className="venue-top__bar">{children}</div>
      </VenueFace>
    </header>
  )
}

/** Рейтинг и адрес — под картой. Нет отзывов — нет и строки, а не «0,0». */
export function VenueAbout({
  brandName,
  page,
}: {
  brandName: string
  page: VenuePage | undefined
}): ReactElement | null {
  const format = useFormat()
  const rating = page?.rating ?? null

  if (rating === null && page?.address == null) {
    return null
  }

  return (
    <p className="venue-top__about">
      {rating === null ? null : (
        <span>
          <b className="venue-top__star">★ {format.decimal(rating.average)}</b>
          {' · '}
          {format.count('reviews', rating.count)}
        </span>
      )}
      {page?.address == null ? null : <MapLink address={page.address} brandName={brandName} />}
    </p>
  )
}

function MapLink({ address, brandName }: { address: string; brandName: string }): ReactElement {
  const t = useT()

  return (
    <button
      aria-label={`${address}. ${t('venues.onMap')}`}
      className="venue-top__map"
      type="button"
      onClick={() => {
        void openExternal(mapUrl({ brandName, address }))
      }}
    >
      {address}
    </button>
  )
}
