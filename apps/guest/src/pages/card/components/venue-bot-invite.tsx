import { useState } from 'react'
import type { ReactElement } from 'react'
import { VenueBotInvite } from '@positive/contracts'

import { ApiError } from '../../../shared/api/api-client'
import { useT } from '../../../shared/i18n/i18n-context'
import { useSession } from '../../../shared/session/session-context'

/**
 * «Получать сообщения от заведения» на карте гостя. docs/02, раздел 2.14.
 *
 * ПОЧЕМУ ЭТО ОТДЕЛЬНАЯ КНОПКА, А НЕ АВТОМАТИКА. Telegram не даёт боту писать
 * первым: связать чат может только сам гость, нажав «Запустить» у бота кафе.
 * Сделать это за него нельзя — можно лишь дать ссылку.
 *
 * ССЫЛКА БЕРЁТСЯ ПО НАЖАТИЮ, А НЕ ЗАРАНЕЕ. В ней одноразовый код, живущий час:
 * выданный при открытии карты, он протух бы к моменту, когда гость до него
 * дошёл.
 *
 * У ЗАВЕДЕНИЯ БЕЗ СВОЕГО БОТА — «ПОКА НЕДОСТУПНО». Раньше кнопка молча исчезала
 * после нажатия и выглядела поломкой; владелец 15.12.2026: «просто добавь запись
 * пока не доступно». Кошелёк (`venueBot`, `?detail=1`) говорит об этом заранее —
 * кнопка сразу неактивна. От API старше карты поля нет: узнаём по ответу «нет бота».
 * Общий бот POSitive гостю пишет как прежде — это только бот самого заведения.
 */
export function VenueBotInviteButton({
  tenantId,
  available,
}: {
  tenantId: string
  /** `venueBot` из кошелька; undefined — API старше карты, узнаём по нажатию. */
  available?: boolean | undefined
}): ReactElement {
  const t = useT()
  const { authPost } = useSession()
  const [state, setState] = useState<'idle' | 'loading' | 'noBot'>('idle')

  // Кошелёк обновляется опросом: подключило заведение бота — кнопка оживает сама.
  if (available === false || state === 'noBot') {
    return (
      <button className="row-button" disabled type="button">
        {t('venueBot.connect')} · {t('venueBot.unavailable')}
      </button>
    )
  }

  const open = (): void => {
    setState('loading')

    const run = async (): Promise<void> => {
      try {
        const invite = await authPost(
          `/guest/venues/${encodeURIComponent(tenantId)}/bot/invite`,
          {},
          VenueBotInvite,
        )

        // Открываем в той же вкладке: Telegram перехватит ссылку и откроет
        // приложение, а всплывающее окно браузер на телефоне может и закрыть.
        window.location.href = invite.url
      } catch (error) {
        // Своего бота у заведения нет — кнопка остаётся, «Пока недоступно». Прочие сбои
        // (сеть, лимит) — кнопка снова доступна: «недоступно» было бы неправдой.
        setState(error instanceof ApiError && error.status === 404 ? 'noBot' : 'idle')
      }
    }

    void run()
  }

  return (
    <button className="row-button" disabled={state === 'loading'} type="button" onClick={open}>
      {t(state === 'loading' ? 'venueBot.opening' : 'venueBot.connect')}
    </button>
  )
}
