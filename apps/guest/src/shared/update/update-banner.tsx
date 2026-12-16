import { useState, type ReactElement } from 'react'

import { shouldOfferUpdate } from '@positive/contracts'

import { useT } from '../i18n/i18n-context'
import { getDismissedBuild, setDismissedBuild } from './app-update'
import { useAppUpdate } from './use-app-update'

/**
 * «Доступна новая версия · Обновить» — только в приложении для Android.
 *
 * ОДНА КНОПКА: новые экраны скачивает и открывает сама оболочка, без установки (владелец
 * 16.12.2026: «если приложение посик просто одна кнопка обновить и все … хотелось бы чтобы
 * было как в посике»). Решение 14.12 — всегда скачивать APK — этим отменено; то, что экраны
 * лежат в телефоне, а не грузятся с сайта, осталось. Образец — плашка кассы POSitive.
 *
 * Сменилась сама оболочка — плашка прямо говорит про установку. «Скачать» там обычная
 * ссылка: Capacitor отдаёт чужой адрес системе, браузер скачивает APK, Android спрашивает «Установить?». «Позже» прячет до следующей сборки.
 * В вебе и без номера сборки не появляется и сервер не спрашивает никогда.
 */
export function UpdateBanner(): ReactElement | null {
  const t = useT()
  const { installed, update, progress, install } = useAppUpdate()
  const [dismissed, setDismissed] = useState(getDismissedBuild)

  if (
    installed === null ||
    update === null ||
    !shouldOfferUpdate(installed, update.build, dismissed)
  ) {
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
            : progress === 'failed'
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
          disabled={progress === 'loading'}
          type="button"
          onClick={install}
        >
          {t(progress === 'loading' ? 'update.loading' : 'update.action')}
        </button>
      )}
      {progress === 'loading' ? null : (
        <button className="update-banner__later" type="button" onClick={later}>
          {t('update.later')}
        </button>
      )}
    </div>
  )
}
