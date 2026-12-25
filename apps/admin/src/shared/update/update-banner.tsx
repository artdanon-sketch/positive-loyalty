import { useMutation } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'

import { shouldOfferUpdate } from '@positive/contracts'

import { useT } from '../i18n'
import { getDismissedBuild, installedBuild, setDismissedBuild } from './app-update'
import { installWebRelease } from './live-update'
import { useAppUpdate } from './use-app-update'
import { useQuietUpdate } from './use-quiet-update'

/**
 * «Доступна новая версия · Обновить» в приложениях «Владелец» и «Касса» для Android.
 *
 * Близнец плашки карты гостя (`apps/guest/src/shared/update/update-banner.tsx`, там же —
 * почему так и решения владельца 14 и 16.12.2026). Общего React-пакета у фронтов нет,
 * поэтому копия; правишь одну — поправь и другую.
 *
 * ЗДЕСЬ ОНА ЗАПАСНАЯ (владелец 26.12.2026): обычно новая сборка ставится сама, пока
 * программой не пользуются, — use-quiet-update.ts. У карты гостя так не сделано.
 *
 * «Обновить» меняет экраны без установки; «Скачать» (сменилась оболочка) — обычная ссылка
 * на APK: браузер скачивает, Android спрашивает «Установить?», подтверждает человек.
 */
export function UpdateBanner({
  hasUnsent,
}: {
  /** Есть чеки, ждущие отправки: пока они на устройстве, сами ничего не меняем. */
  hasUnsent: () => boolean
}): ReactElement | null {
  const t = useT()
  const [installed] = useState(installedBuild)
  const [dismissed, setDismissed] = useState(getDismissedBuild)
  const install = useMutation({ mutationFn: installWebRelease })

  const { data: update } = useAppUpdate()
  const isInstalling = useQuietUpdate(update, hasUnsent)

  if (isInstalling) {
    return (
      <div className="splash splash--over" role="status">
        <span className="app-header__mark" aria-hidden="true" />
        <p className="state__title">{t('update.quiet')}</p>
        <p className="state__hint">{t('update.quietHint')}</p>
      </div>
    )
  }

  if (installed === null || !update || !shouldOfferUpdate(installed, update.build, dismissed)) {
    return null
  }

  const later = (): void => {
    setDismissedBuild(update.build)
    setDismissed(update.build)
  }

  return (
    <div className="update-banner" role="status">
      <span className="update-banner__text">
        {t(
          update.kind === 'apk'
            ? 'update.install'
            : install.isError
              ? 'update.failed'
              : 'update.ready',
        )}
      </span>
      {update.kind === 'apk' ? (
        <a className="update-banner__action" href={update.apkUrl}>
          {t('update.download')}
        </a>
      ) : (
        <button
          className="update-banner__action"
          disabled={install.isPending}
          type="button"
          onClick={() => {
            install.mutate(update.release)
          }}
        >
          {t(install.isPending ? 'update.loading' : 'update.action')}
        </button>
      )}
      {install.isPending ? null : (
        <button className="update-banner__later" type="button" onClick={later}>
          {t('update.later')}
        </button>
      )}
    </div>
  )
}
