import { AppReleaseResponse, encodeTelegramStart, TelegramBotName } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'

import { apiRequest } from '../../shared/api/api-client'
import { isNativeApp } from '../../shared/config/platform'
import type { PendingInvite } from '../../shared/invite/pending-invite'
import { insideTelegram } from '../../shared/telegram/mini-app'

/** Пакет и схема — как в AndroidManifest.xml приложения гостя. */
const APP_PACKAGE = 'app.positive.loyalty.guest'
const APP_SCHEME = 'positive-loyalty'

/** Приглашение друга или табличка — то, что умеют принять и Telegram, и приложение. */
type VenueLink = Exclude<PendingInvite, { kind: 'partner' }>

/** Адреса двух других способов открыть карту; null — способа сейчас нет. */
export interface OpenWays {
  readonly telegramUrl: string | null
  readonly android: { readonly openUrl: string; readonly apkUrl: string } | null
}

export const telegramOpenUrl = (bot: string, invite: VenueLink): string =>
  `https://t.me/${bot}?startapp=${encodeTelegramStart(invite)}`

/**
 * Приложение с тем же приглашением. Chrome открывает установленное приложение, а нет его —
 * идёт по запасному адресу и скачивает APK. Приглашение через установку файла не проходит,
 * поэтому страница просит после установки нажать ту же кнопку ещё раз.
 */
export const androidOpenUrl = (apkUrl: string, invite: VenueLink): string => {
  const query = new URLSearchParams({
    venue: invite.tenantId,
    [invite.kind === 'referral' ? 'ref' : 'src']: invite.code,
  })

  return (
    `intent://open?${query.toString()}#Intent;scheme=${APP_SCHEME};package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(apkUrl)};end`
  )
}

/** Дольше не держим гостя без кнопок входа: не успели узнать способы — обычный вход. */
const ANSWER_MS = 1_500

const quietly = async <T>(request: Promise<T>): Promise<T | null> => request.catch(() => null)

const findWays = async (invite: VenueLink): Promise<OpenWays> => {
  // Приложение — только для Android: в магазинах его нет, на iPhone ставить нечего.
  const android = /android/i.test(navigator.userAgent)
  const [bot, apk] = await Promise.all([
    quietly(apiRequest('/auth/social/telegram/bot', TelegramBotName)),
    android ? quietly(apiRequest('/app-releases/guest', AppReleaseResponse)) : null,
  ])

  return {
    telegramUrl:
      bot === null || bot.botUsername === null ? null : telegramOpenUrl(bot.botUsername, invite),
    android:
      apk === null ? null : { openUrl: androidOpenUrl(apk.apkUrl, invite), apkUrl: apk.apkUrl },
  }
}

/**
 * Спрашивать ли «чем открыть». Только по ссылке друга или табличке и только в браузере:
 * в приложении и в Telegram гость уже выбрал. `null` — спрашивать не о чем.
 *
 * Блогера не спрашиваем: его токен одноразовый, в ссылку Telegram не входит, а
 * приложение со старыми экранами его потеряло бы. Входит в браузере — карта та же.
 */
export function useOpenWays(pending: PendingInvite | null): {
  readonly loading: boolean
  readonly ways: OpenWays | null
} {
  const invite = pending?.kind === 'partner' ? null : pending
  const enabled = invite !== null && !isNativeApp() && !insideTelegram()
  const query = useQuery({
    queryKey: ['open-ways', invite],
    queryFn: () =>
      invite === null
        ? null
        : Promise.race([
            findWays(invite),
            new Promise<null>((resolve) => {
              window.setTimeout(resolve, ANSWER_MS, null)
            }),
          ]),
    enabled,
    // Без сети TanStack Query запрос придержал бы — а с ним и кнопки входа.
    networkMode: 'always',
    staleTime: Infinity,
  })
  const ways = query.data ?? null

  return {
    loading: enabled && query.isPending,
    ways: ways === null || (ways.telegramUrl === null && ways.android === null) ? null : ways,
  }
}
