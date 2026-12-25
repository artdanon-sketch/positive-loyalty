import { shouldOfferUpdate } from '@positive/contracts'
import { useMutation } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { fill } from '../format/fill'
import { useT } from '../i18n'
import { installedBuild } from './app-update'
import { installWebRelease } from './live-update'
import { useAppUpdate } from './use-app-update'

/**
 * «Версия 251 · Последняя» и «Проверить обновление» — в «Ещё» и в профиле кассы.
 * В браузере строки нет: там всегда последняя версия.
 */
export function VersionLine(): ReactElement | null {
  const t = useT()
  const installed = installedBuild()
  const { data: update, isFetching, refetch } = useAppUpdate()
  const install = useMutation({ mutationFn: installWebRelease })

  if (installed === null) {
    return null
  }

  // «Позже» прячет плашку, а не новость: здесь спросили сами.
  const next = update && shouldOfferUpdate(installed, update.build, null) ? update : null
  const state = isFetching
    ? 'version.checking'
    : install.isError
      ? 'update.failed'
      : next === null
        ? 'version.latest'
        : 'version.newer'

  return (
    <div className="version">
      <p>
        <b>{fill(t('version.number'), { n: installed })}</b>
        <span role="status">{t(state)}</span>
      </p>
      {next?.kind === 'apk' ? (
        <a className="button" href={next.apkUrl}>
          {t('update.download')}
        </a>
      ) : (
        <button
          className="button"
          type="button"
          disabled={isFetching || install.isPending}
          onClick={() => {
            if (next === null) {
              void refetch()
            } else {
              install.mutate(next.release)
            }
          }}
        >
          {t(
            install.isPending
              ? 'update.loading'
              : next === null
                ? 'version.check'
                : 'update.action',
          )}
        </button>
      )}
    </div>
  )
}
