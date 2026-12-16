import { useCallback } from 'react'

import { ApiError } from '../api/api-client'
import { useLocale, useT } from '../i18n/i18n-context'
import { failureOf, failureRef, isSignIn, reportFailure } from './failure'

const TEXT = {
  offline: 'trouble.offline.line',
  server: 'trouble.server.line',
  session: 'trouble.session.line',
  stale: 'trouble.stale.line',
  other: 'trouble.other.line',
} as const

/**
 * Ошибка одной строкой — под кнопкой или полем, где экрану с картинкой не место.
 *
 * Отказ, который сервер объяснил («Код уже использован»), — его словами: там и есть ответ,
 * что делать. Но пишет он по-русски, поэтому остальным языкам — общая фраза. Технического
 * текста здесь не бывает: вместо него номер.
 */
export function useErrorText(): (error: unknown) => string {
  const t = useT()
  const locale = useLocale()

  return useCallback(
    (error) => {
      if (error instanceof ApiError && error.status === 429) {
        return t('trouble.tooOften')
      }
      const explained =
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        (error.status !== 401 || isSignIn(error)) &&
        error.code !== 'UNKNOWN' &&
        error.code !== 'VALIDATION_FAILED'
      if (explained && locale === 'ru') {
        return error.message
      }

      if (error instanceof ApiError && error.status === 401 && isSignIn(error)) {
        return t('trouble.signin.line')
      }

      reportFailure(error)
      const ref = failureRef(error)
      const text = t(TEXT[failureOf(error)])

      return ref === null ? text : `${text} № ${ref}`
    },
    [locale, t],
  )
}
