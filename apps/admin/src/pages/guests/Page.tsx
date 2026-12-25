import type { ReactElement } from 'react'

import { useShowsAllHere } from '../../app/use-shows-all-here'
import { useNetwork } from '../../shared/network/use-network'
import { useT } from '../../shared/i18n'
import { NetworkGuests } from './network/network-guests'
import { VenueGuests } from './venue-guests'

/** «Гости»: одного заведения или всей сети владельца — тем же списком и той же карточкой. */
export function GuestsPage(): ReactElement {
  const t = useT()
  const { isPending } = useNetwork()
  const showsAll = useShowsAllHere()

  if (isPending) {
    return (
      <div className="state" role="status">
        <p className="state__title">{t('common.loading')}</p>
      </div>
    )
  }

  return showsAll ? <NetworkGuests /> : <VenueGuests />
}
