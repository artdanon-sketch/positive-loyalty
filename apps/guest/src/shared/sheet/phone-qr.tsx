import { useState } from 'react'
import type { ReactElement } from 'react'

import { QrCode } from '../../pages/card/components/qr-code'
import { useT } from '../i18n/i18n-context'

/**
 * QR для ДРУГОГО телефона: навёл камеру — открылась карта в Telegram. Владелец 16.12.2026:
 * «в приложении сделай кюар чтобы его можно было другим телефоном отсканировать чтобы зайти
 * через телеграмм».
 *
 * ⚠ ЭТО НЕ КОД ДЛЯ КАССЫ И НЕ ВХОД. Внутри обычная ссылка: ни кода карты, ни токена. На том
 * телефоне откроется карта его хозяина, а сфотографированный через плечо QR ничего не даст.
 * Поэтому подпись говорит про другой телефон, а не «покажите», как на листе кода.
 *
 * Без Telegram — та же ссылка для браузера, переключателем: два QR рядом камера путает.
 */
export function PhoneQr({
  telegramUrl,
  browserUrl,
  browserHint,
  telegramHint,
}: {
  /** null — бота нет: остаётся браузер. */
  telegramUrl: string | null
  browserUrl: string
  browserHint: string
  /** Подпись под QR для Telegram; по умолчанию — «откроется Telegram». */
  telegramHint?: string
}): ReactElement {
  const t = useT()
  const [browser, setBrowser] = useState(false)
  const inBrowser = browser || telegramUrl === null

  return (
    <>
      <div className="sheet__qr">
        <QrCode
          value={inBrowser ? browserUrl : telegramUrl}
          label={t(inBrowser ? 'phoneQr.altBrowser' : 'phoneQr.altTelegram')}
          size={260}
          light
        />
      </div>
      <p className="sheet__hint" role="status">
        {inBrowser ? browserHint : (telegramHint ?? t('phoneQr.telegramHint'))}
      </p>
      {telegramUrl === null ? null : (
        <button
          className="sheet__switch"
          type="button"
          onClick={() => {
            setBrowser(!browser)
          }}
        >
          {t(browser ? 'phoneQr.toTelegram' : 'phoneQr.toBrowser')}
        </button>
      )}
    </>
  )
}
