import { decodeTelegramStart, encodeTelegramStart, TelegramBotName } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { apiRequest } from '../../../shared/api/api-client'
import { useT } from '../../../shared/i18n/i18n-context'
import { openOutside } from '../../../shared/native/open-external'
import { telegramInitData, telegramStartParam } from '../../../shared/telegram/mini-app'

/**
 * Карта открыта в прежнем боте — по старому QR, табличке или «Моей карте» в старом чате.
 * docs/02, раздел 1.3.4. Карта работает и здесь; плашка зовёт в нового бота, потому что писать
 * гостю он сможет только после «Начать». Ссылка ведёт в ЧАТ и несёт тот же хвост: приглашение
 * и табличка в новом боте не теряются.
 */
export function MovedBot(): ReactElement | null {
  const t = useT()
  const initData = telegramInitData()
  const { data: bot } = useQuery({
    queryKey: ['telegram-moved'],
    queryFn: async () => {
      const body = { initData }
      // Сервер старше карты или молчит — плашки просто нет.
      return apiRequest('/auth/social/telegram/moved', TelegramBotName, { method: 'POST', body })
        .then(({ botUsername }) => botUsername)
        .catch(() => null)
    },
    enabled: initData !== null,
    staleTime: Infinity,
  })

  if (bot === undefined || bot === null) {
    return null
  }

  const start = decodeTelegramStart(telegramStartParam())
  const url = `https://t.me/${bot}${start === null ? '' : `?start=${encodeTelegramStart(start)}`}`

  return (
    <section className="install" aria-labelledby="moved-title">
      <h2 className="card__sectionTitle" id="moved-title">
        {t('movedBot.title')}
      </h2>
      <p className="install__hint">{t('movedBot.hint').replace('{bot}', bot)}</p>
      <button
        className="install__button"
        type="button"
        onClick={() => {
          void openOutside(url)
        }}
      >
        {t('movedBot.open')}
      </button>
    </section>
  )
}
