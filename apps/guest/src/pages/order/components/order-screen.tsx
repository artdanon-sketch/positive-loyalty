import { useRef, type ReactElement } from 'react'

import { useLocale, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { ScreenHead } from '../../../shared/navigation/screen-head'
import { frameName, type OrderTarget } from '../../../shared/order/embed'
import { useOrderTicket } from '../../../shared/order/use-order-ticket'
import { telegramHeadHasBack } from '../../../shared/telegram/mini-app'
import { useTelegramBack } from '../../../shared/telegram/use-telegram-back'
import { useLeave } from '../use-leave'
import { useOrderFrame } from '../use-order-frame'
import { useVisibleBox } from '../use-visible-box'
import { OrderFailed } from './order-failed'
import { OutsideNote } from './outside-note'

/**
 * Сайт заведения под нашей полоской «назад» с названием. В Telegram полоски нет: владелец
 * 27.12.2026 — «две подряд полоски бонусок и кефир это много», уводит стрелка Telegram.
 * Сайт не открылся — полоска возвращается: на экране должно быть видно, чьё меню не открылось.
 */
export function OrderScreen({ target }: { target: OrderTarget }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const frame = useRef<HTMLIFrameElement>(null)
  const { leave, leaving } = useLeave()
  const box = useVisibleBox()
  const ticket = useOrderTicket(target.venueId, target.orderNumber)
  const site = useOrderFrame(target, frame, leave)
  const telegramHead = telegramHeadHasBack()
  useTelegramBack(telegramHead ? leave : null)
  const hidden = leaving || site.phase !== 'shown'

  return (
    <main className="order-screen" style={{ top: box.top, height: box.height }}>
      {telegramHead && site.phase !== 'failed' ? null : (
        <ScreenHead title={target.name} back onBack={leave} />
      )}
      {site.outside === null || leaving ? null : (
        <OutsideNote
          kind={site.outside.kind}
          onOpen={site.openAgain}
          onClose={site.forgetOutside}
        />
      )}
      <div className="order-screen__body" aria-busy={hidden}>
        {site.phase === 'failed' && !leaving ? (
          <OrderFailed
            name={target.name}
            onOpen={() => {
              void openExternal(target.url, ticket)
            }}
            onRetry={site.retry}
          />
        ) : (
          <>
            {site.src === null ? null : (
              <iframe
                ref={frame}
                className="order-screen__frame"
                name={frameName(locale)}
                src={site.src}
                title={target.name}
                allow="geolocation; clipboard-write; web-share"
                style={{
                  width: `${String(100 / box.zoom)}%`,
                  height: `${String(100 / box.zoom)}%`,
                  transform: box.zoom === 1 ? undefined : `scale(${String(box.zoom)})`,
                }}
                onLoad={site.onLoad}
              />
            )}
            {hidden ? (
              <div className="order-screen__wait" role="status">
                <span className="order-screen__spinner" aria-hidden="true" />
                <p>{t('orderScreen.loading')}</p>
              </div>
            ) : null}
          </>
        )}
      </div>
    </main>
  )
}
