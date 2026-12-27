import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useErrorText } from '../errors/error-text'
import { useSession } from '../session/session-context'
import { openVenueFrom } from '../venue/selected-venue'

import {
  bindNativeDevice,
  listen,
  pushPlugin,
  pushTarget,
  releaseNativeDevice,
  savedDeviceToken,
  serverSendsToDevices,
} from './native-push'
import { pushState } from './push-support'
import type { PushControls } from './use-push'
import { claimWebPush } from './web-push'

/** Уведомления в APK: те же кнопки, что у Web Push, но через Firebase. */
export function useNativePush(): PushControls {
  const { authGet, authPost } = useSession()
  const [serverReady, setServerReady] = useState(false)
  const [denied, setDenied] = useState(false)
  const [subscribed, setSubscribed] = useState(() => savedDeviceToken() !== null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorText = useErrorText()

  useEffect(() => {
    const plugin = pushPlugin()
    if (plugin === null) {
      return
    }
    let cancelled = false
    void Promise.all([serverSendsToDevices(authGet), plugin.checkPermissions()]).then(
      ([ready, { receive }]) => {
        if (!cancelled) {
          setServerReady(ready)
          setDenied(receive === 'denied')
        }
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [authGet])

  const run = useCallback(
    (work: () => Promise<void>): void => {
      if (busy) {
        return
      }
      setBusy(true)
      setError(null)
      work()
        .catch((cause: unknown) => {
          setError(errorText(cause))
        })
        .finally(() => {
          setBusy(false)
        })
    },
    [busy, errorText],
  )

  const enable = useCallback((): void => {
    run(async () => {
      const plugin = pushPlugin()
      if (plugin === null) {
        return
      }
      const { receive } = await plugin.requestPermissions()
      setDenied(receive === 'denied')
      if (receive === 'granted') {
        await bindNativeDevice(plugin, authPost)
        setSubscribed(true)
      }
    })
  }, [authPost, run])

  const disable = useCallback((): void => {
    run(async () => {
      await releaseNativeDevice(authPost)
      setSubscribed(false)
    })
  }, [authPost, run])

  return {
    state: pushState({
      supported: pushPlugin() !== null,
      serverReady,
      permission: denied ? 'denied' : subscribed ? 'granted' : 'default',
      subscribed,
    }),
    enable,
    disable,
    busy,
    error,
  }
}

/**
 * Пока гость вошёл: обновить токен (Firebase меняет его сам) и открыть нужный экран
 * по нажатию на уведомление. В браузере — закрепить подписку за вошедшим. Уведомления
 * выключены — ничего не делает.
 */
export function usePushSession(): void {
  const { authPost } = useSession()
  const navigate = useNavigate()

  useEffect(() => {
    const plugin = pushPlugin()
    if (plugin === null) {
      claimWebPush(authPost).catch(() => undefined)
      return
    }
    const stop = listen(plugin, 'pushNotificationActionPerformed', (data) => {
      const target = pushTarget(data)
      if (target !== null) {
        openVenueFrom(new URL(target, window.location.origin).searchParams)
        void navigate(target)
      }
    })
    if (savedDeviceToken() !== null) {
      bindNativeDevice(plugin, authPost).catch(() => undefined)
    }
    return stop
    // Один раз на вход.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
