import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { ReviewPrompt } from '../card/components/review-prompt'
import { VenueMessage } from '../card/components/venue-message'
import { useWallet } from '../card/hooks'

/**
 * «Сообщения и отзывы» — написать заведению и оценить визит. Строки профиля
 * «Сообщения» и «Обратная связь» ведут сюда: у нас это один разговор с заведением.
 */
export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const memberships = wallet.data?.memberships ?? []

  return (
    <main className="card screen">
      <ScreenHead title={t('messages.title')} back />
      {memberships.length > 0 ? <ReviewPrompt /> : null}
      <VenueMessage memberships={memberships} />
    </main>
  )
}
