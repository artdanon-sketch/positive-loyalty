import type { ReactElement } from 'react'

import { isNativeApp } from '../../../shared/config/platform'
import { useT } from '../../../shared/i18n/i18n-context'
import { useNativePush } from '../../../shared/push/use-native-push'
import { useHasOrders } from '../hooks'
import { usePush } from '../../../shared/push/use-push'
import type { PushControls } from '../../../shared/push/use-push'

/**
 * «Включить уведомления» на карте гостя. docs/02, раздел 2.10.
 *
 * ЧЕСТНОЕ ОБЕЩАНИЕ ВМЕСТО «БУДЬТЕ В КУРСЕ». Гость даёт разрешение один раз
 * и навсегда, поэтому он должен понимать, что именно придёт: сообщения
 * заведения — подарок ко дню рождения, новая акция, — а не «новости сервиса».
 *
 * ЗАПРЕТ ПОКАЗЫВАЕМ СЛОВАМИ, А НЕ КНОПКОЙ. После «запретить» браузер второй раз
 * не спросит, и кнопка «включить» молча ничего не сделает. Вернуть разрешение
 * можно только в настройках браузера — так и пишем.
 */
export function NotifyCard({
  points,
}: {
  /** false — у гостя только заведения без баллов: обещаем сообщения об отметках. */
  points: boolean
}): ReactElement {
  // В APK Web Push нет: там уведомления идут через Firebase.
  return isNativeApp() ? <NativeNotify points={points} /> : <WebNotify points={points} />
}

const WebNotify = ({ points }: { points: boolean }): ReactElement | null => (
  <NotifyView points={points} push={usePush()} />
)
const NativeNotify = ({ points }: { points: boolean }): ReactElement | null => (
  <NotifyView points={points} push={useNativePush()} />
)

function NotifyView({
  push,
  points,
}: {
  push: PushControls
  points: boolean
}): ReactElement | null {
  const t = useT()
  const hint = t(points ? 'notify.hint' : 'notify.hintVisits')
  const hasOrders = useHasOrders()

  if (push.state.kind === 'hidden') {
    return null
  }

  return (
    <section className="install" aria-labelledby="notify-title">
      <h2 className="card__sectionTitle" id="notify-title">
        {t('notify.title')}
      </h2>

      {push.state.kind === 'blocked' ? (
        <p className="install__hint">{t('notify.blocked')}</p>
      ) : push.state.kind === 'on' ? (
        <>
          <p className="install__hint">{t('notify.on')}</p>
          <button
            className="install__button install__button--ghost"
            disabled={push.busy}
            type="button"
            onClick={push.disable}
          >
            {t('notify.off')}
          </button>
        </>
      ) : (
        <>
          <p className="install__hint">{hasOrders ? `${hint} ${t('notify.ordersHint')}` : hint}</p>
          <button
            className="install__button"
            disabled={push.busy}
            type="button"
            onClick={push.enable}
          >
            {t('notify.enable')}
          </button>
        </>
      )}

      {push.error !== null ? (
        <p className="install__hint install__hint--error" role="alert">
          {push.error}
        </p>
      ) : null}
    </section>
  )
}
