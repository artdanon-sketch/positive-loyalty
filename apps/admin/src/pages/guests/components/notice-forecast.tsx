import type { ReactElement } from 'react'
import type { GuestNoticeForecast } from '@positive/contracts'

import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'

const TEXT: Readonly<Record<GuestNoticeForecast, TranslationKey>> = {
  WILL_SEND: 'guestNotice.WILL_SEND',
  MUTED: 'guestNotice.MUTED',
  NO_CHANNEL: 'guestNotice.NO_CHANNEL',
}

/** Узнает ли гость о том, что владелец только что сделал. Сервер не ответил — молчим. */
export function NoticeForecast({
  notice,
}: {
  notice: GuestNoticeForecast | undefined
}): ReactElement | null {
  const t = useT()

  return notice === undefined ? null : <span className="gift__notice">{t(TEXT[notice])}</span>
}
