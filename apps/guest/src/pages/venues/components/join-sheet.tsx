import type { ReactElement } from 'react'
import type { GuestMe, ListedVenue } from '@positive/contracts'

import { useErrorText } from '../../../shared/errors/error-text'
import type { TranslationKey } from '../../../shared/i18n/dictionaries'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { OrderLink } from '../../card/components/order-link'
import { useMe } from '../../card/hooks'
import type { useJoinFromList } from '../../card/hooks'
import { visitsRule } from '../../../shared/venue/visits'
import { mapUrl, venueRateText } from '../venue-filter'
import { KIND_LABEL, kindOf } from '../venue-kind'

/** Новое заведение: что даёт, где оно и «Вступить». Что заведение увидит — до вступления. */
export function JoinSheet({
  venue,
  join,
  onClose,
}: {
  venue: ListedVenue
  join: ReturnType<typeof useJoinFromList>
  onClose: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const errorText = useErrorText()
  const me = useMe()
  const rule = visitsRule(venue.visits, t)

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
        {rule === null ? null : <li>{rule}</li>}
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
          join.mutate(venue.tenantId)
        }}
      >
        {join.isPending ? t('venues.joining') : t('venues.join')}
      </button>
      <p className="sheet__hint">{t(consentKey(me.data))}</p>
      {venue.orderUrl === null ? null : (
        <OrderLink name={venue.brandName} small url={venue.orderUrl} venueId={null} />
      )}
    </BottomSheet>
  )
}

/**
 * Обещаем ровно то, что заведение увидит: у вошедших через Telegram и Google телефона обычно
 * нет. Профиль не прочитался или пуст — общая фраза «если вы их указали».
 */
function consentKey(me: GuestMe | undefined): TranslationKey {
  const named = me?.displayName != null && me.displayName.trim() !== ''
  const phoned = me?.phoneMasked != null

  if (named && phoned) {
    return 'venues.consent.both'
  }
  return named ? 'venues.consent.name' : phoned ? 'venues.consent.phone' : 'venues.consent'
}
