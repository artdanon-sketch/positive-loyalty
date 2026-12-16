import { useState } from 'react'
import type { ReactElement } from 'react'
import type { GuestLoginMethod } from '@positive/contracts'

import { publicCardUrl } from '../../../shared/config/public-url'
import { useT } from '../../../shared/i18n/i18n-context'
import { telegramLink } from '../../../shared/invite/invite-link'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useSheet } from '../../../shared/sheet/use-sheet'
import { PhoneQr } from '../../../shared/sheet/phone-qr'
import { useTelegramBot } from '../../../shared/telegram/use-telegram-bot'
import { LinkLogins } from './link-logins'

/**
 * «Открыть на другом телефоне» — своя карта на втором телефоне или планшете.
 *
 * TELEGRAM НЕ ПОДКЛЮЧЁН — СНАЧАЛА ПОДКЛЮЧИТЬ. Иначе там откроется новая, пустая карта: почты
 * Telegram не даёт, и узнать в нём того же человека не по чему (docs/02, раздел 1.3.2).
 * Подключили — на месте кнопки сразу появляется QR.
 */
export function OtherPhone({
  methods,
}: {
  /** undefined — способы входа ещё не пришли. */
  readonly methods: readonly GuestLoginMethod[] | undefined
}): ReactElement {
  const t = useT()
  const { open, show, close, trigger } = useSheet('other-phone')
  const bot = useTelegramBot()
  const ready = bot !== undefined && methods !== undefined
  const [noTelegram, setNoTelegram] = useState(false)
  const telegram = bot != null && !noTelegram
  const needsLink = ready && telegram && !methods.includes('TELEGRAM')

  return (
    <>
      <button
        ref={trigger}
        className="menu__row menu__row--button"
        type="button"
        aria-haspopup="dialog"
        onClick={show}
      >
        <span className="menu__icon" aria-hidden="true">
          📱
        </span>
        <span className="menu__label">{t('phoneQr.open')}</span>
        <span className="menu__chevron" aria-hidden="true">
          ›
        </span>
      </button>
      {open ? (
        <BottomSheet
          title={t('phoneQr.open')}
          sub={t(needsLink ? 'phoneQr.linkFirst' : 'phoneQr.sub')}
          onClose={close}
        >
          {needsLink ? (
            <>
              <LinkLogins methods={methods} telegramOnly />
              <button
                className="sheet__switch"
                type="button"
                onClick={() => {
                  setNoTelegram(true)
                }}
              >
                {t('phoneQr.toBrowser')}
              </button>
            </>
          ) : ready ? (
            <PhoneQr
              telegramUrl={telegram ? telegramLink(bot) : null}
              browserUrl={`${publicCardUrl()}/`}
              browserHint={t('phoneQr.ownBrowserHint')}
            />
          ) : (
            <div className="sheet__qr">
              <p className="sheet__hint">{t('card.qr.loading')}</p>
            </div>
          )}
        </BottomSheet>
      ) : null}
    </>
  )
}
