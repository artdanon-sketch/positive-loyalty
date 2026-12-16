import type { ReactElement } from 'react'
import type { ListedVenue } from '@positive/contracts'

import { useErrorText } from '../../../shared/errors/error-text'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { OrderLink } from '../../card/components/order-link'
import { useJoinFromList } from '../../card/hooks'
import { mapUrl, venueRateText } from '../venue-filter'
import { KIND_LABEL, kindOf } from '../venue-kind'

/** Новое заведение: что даёт, где оно и «Вступить». Про телефон и имя — до кнопки. */
export function JoinSheet({
  venue,
  onClose,
  onJoined,
}: {
  venue: ListedVenue
  onClose: () => void
  onJoined: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const errorText = useErrorText()
  const join = useJoinFromList()

  return (
    <BottomSheet
      close={t('venues.notNow')}
      sub={t(KIND_LABEL[kindOf(venue)])}
      title={venue.brandName}
      onClose={onClose}
    >
      <ul className="join-sheet__perks">
        {venue.welcome === null ? null : (
          <li>
            {t(
              venue.welcome.trigger === 'ON_JOIN'
                ? 'venues.welcome.visit'
                : 'venues.welcome.purchase',
            ).replace('{amount}', format.bahtShort(venue.welcome.amount))}
          </li>
        )}
        {venue.earnRate > 0 ? <li>{venueRateText(venue, t, format.percent)}</li> : null}
      </ul>

      {venue.address === null && venue.point === null ? null : (
        <p className="join-sheet__place">
          {venue.address}{' '}
          <button
            className="join-sheet__map"
            type="button"
            onClick={() => {
              void openExternal(mapUrl(venue))
            }}
          >
            {t('venues.onMap')}
          </button>
        </p>
      )}

      {join.isError ? (
        <p className="sheet__hint sheet__hint--error" role="alert">
          {errorText(join.error)}
        </p>
      ) : null}

      <button
        className="sheet__done"
        disabled={join.isPending}
        type="button"
        onClick={() => {
          join.mutate(venue.tenantId, { onSuccess: onJoined })
        }}
      >
        {join.isPending ? t('venues.joining') : t('venues.join')}
      </button>
      <p className="sheet__hint">{t('venues.consent')}</p>
      {venue.orderUrl === null ? null : <OrderLink small url={venue.orderUrl} venueId={null} />}
    </BottomSheet>
  )
}
