import type { ReactElement } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GuestNoticeSettings } from '@positive/contracts'

import { useErrorText } from '../../../shared/errors/error-text'
import { useT } from '../../../shared/i18n/i18n-context'
import { useSession } from '../../../shared/session/session-context'

const KEY = ['guest', 'notices'] as const

/**
 * «Сообщения о баллах и подарках» — включить или выключить. docs/02, раздел 5.6.15.
 *
 * Отдельно от «Уведомлений»: там разрешение этого устройства, здесь — выбор гостя на всех
 * устройствах и в Telegram. Сервер настройки не знает (старый) — блока нет.
 */
export function PointsNotices({
  points,
}: {
  /** false — у гостя только заведения без баллов: пишем об отметках. */
  points: boolean
}): ReactElement | null {
  const t = useT()
  const errorText = useErrorText()
  const { authGet, authPut } = useSession()
  const queryClient = useQueryClient()
  const settings = useQuery({
    queryKey: KEY,
    queryFn: () => authGet('/guest/me/notices', GuestNoticeSettings),
  })
  const save = useMutation({
    mutationFn: (next: boolean) =>
      authPut(
        '/guest/me/notices',
        { points: next } satisfies GuestNoticeSettings,
        GuestNoticeSettings,
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(KEY, saved)
    },
  })

  if (!settings.isSuccess) {
    return null
  }

  const on = settings.data.points

  return (
    <section className="install" aria-labelledby="points-notices-title">
      <h2 className="card__sectionTitle" id="points-notices-title">
        {t(points ? 'pointsNotices.title' : 'pointsNotices.titleVisits')}
      </h2>
      <p className="install__hint">
        {t(!on ? 'pointsNotices.off' : points ? 'pointsNotices.on' : 'pointsNotices.onVisits')}
      </p>
      <button
        className={on ? 'install__button install__button--ghost' : 'install__button'}
        disabled={save.isPending}
        type="button"
        onClick={() => {
          save.mutate(!on)
        }}
      >
        {t(on ? 'pointsNotices.disable' : 'pointsNotices.enable')}
      </button>
      {save.isError ? (
        <p className="install__hint install__hint--error" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}
    </section>
  )
}
