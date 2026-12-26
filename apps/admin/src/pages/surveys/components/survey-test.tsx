import type { ReactElement } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import type { SurveyTestLink } from '@positive/contracts'

import { useT } from '../../../shared/i18n'
import { Sheet } from '../../../shared/ui/sheet'

/** Проба готова: на телефоне — кнопкой, с компьютера — кодом для камеры телефона. */
export function SurveyTest({
  link,
  onClose,
}: {
  link: SurveyTestLink
  onClose: () => void
}): ReactElement {
  const t = useT()

  return (
    <Sheet title={t('surveys.test.title')} onClose={onClose}>
      <p className="page__subtitle">{t('surveys.test.text')}</p>
      <div className="pos-invite__qr survey-test__qr">
        <QRCodeSVG
          value={link.url}
          size={180}
          level="M"
          bgColor="transparent"
          fgColor="currentColor"
          marginSize={2}
          role="img"
          aria-label={t('surveys.test.qr')}
        />
      </div>
      <a className="button button--primary" href={link.url} target="_blank" rel="noreferrer">
        {t('surveys.test.open')}
      </a>
    </Sheet>
  )
}
