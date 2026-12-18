import type { ReactElement, ReactNode } from 'react'
import type { VenuePage, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { VenueFace } from '../../../shared/venue/venue-face'
import { mapUrl } from '../../venues/venue-filter'
import { venueTitleId } from '../venue-tone'

/**
 * Верх главной — лицо заведения, а не приложения (макет 3, владелец 16.12.2026). Поверх
 * шапки — выбор заведения, сканер и колокольчик: одной строкой, карту с кодом вниз не
 * сдвигают, сколько бы заведений ни было.
 *
 * ПОД НАЗВАНИЕМ — ТОЛЬКО НАСТОЯЩЕЕ: нет отзывов — нет и строки рейтинга, а не «0,0».
 * Название уже написано в шапке (логотипа и фото нет) — второй раз его не показываем,
 * но читалке экрана заголовок остаётся.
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
  const format = useFormat()
  const { tenantId, brandName } = membership
  const named = page?.brand.logo == null && page?.brand.cover == null
  const rating = page?.rating ?? null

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
      <h2 className={named ? 'visually-hidden' : 'venue-top__name'} id={venueTitleId(tenantId)}>
        {brandName}
      </h2>
      {rating === null && page?.address == null ? null : (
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
      )}
    </header>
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
