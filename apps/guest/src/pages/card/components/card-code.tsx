import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { useCardCode } from '../hooks'

/** «482173» → «482 173»: шесть цифр подряд кассир на слух сбивает, по три — нет. */
const formatCardCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/**
 * Шесть цифр под QR — для кассы без сканера.
 *
 * ПО КНОПКЕ, А НЕ ПРИ ОТКРЫТИИ КАРТЫ (ревью круга 1, О1). Код короткий, и чем
 * меньше живых кодов, тем бесполезнее перебор. Карту открывают посмотреть баллы
 * куда чаще, чем показывают кассиру без сканера.
 */
export function CardCode(): ReactElement {
  const t = useT()
  const [shown, setShown] = useState(false)
  const code = useCardCode(shown)

  if (!shown) {
    return (
      <button
        className="card__qrReveal"
        type="button"
        onClick={() => {
          setShown(true)
        }}
      >
        {t('card.qr.showCode')}
      </button>
    )
  }

  // Код не загрузился — QR всё равно работает; ошибку не показываем.
  return code.data === undefined ? (
    <p className="card__qrHint">{t('card.qr.loading')}</p>
  ) : (
    <p className="card__qrCode">
      <span className="card__qrCodeLabel">{t('card.qr.code')}</span>
      <b className="card__qrCodeValue">{formatCardCode(code.data.code)}</b>
    </p>
  )
}
