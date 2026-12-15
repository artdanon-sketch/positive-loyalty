import { useState } from 'react'
import type { ReactElement } from 'react'

import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { inviteTitle, welcomeText } from '../../shared/invite/invite-texts'
import { readInvite } from '../../shared/invite/pending-invite'
import { useInvitePreview } from '../card/hooks'

/**
 * Друг открыл ссылку — до входа он видит, куда и кто зовёт и что получит сам
 * (круг 3, В1). Раньше по ссылке открывался обычный вход без слова о заведении.
 *
 * Ссылка не действует или сеть пропала — плашки нет: вход работает и без неё,
 * а объяснит отказ ответ «вы вступили» на карте.
 */
export function InviteBanner(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const [invite] = useState(readInvite)
  // Приглашение блогеру — не «вас зовут в гости»: плашки нет.
  const preview = useInvitePreview(invite?.kind === 'partner' ? null : invite)

  if (!preview.isSuccess) {
    return null
  }

  return (
    <section className="signin__invite" aria-label={t('invite.claim.label')}>
      <b className="signin__inviteTitle">{inviteTitle(preview.data, t)}</b>
      <span className="signin__inviteText">{welcomeText(preview.data, t, format.points)}</span>
    </section>
  )
}
