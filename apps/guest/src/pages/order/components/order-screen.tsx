import { useRef, type ReactElement } from 'react'

import { useLocale, useT } from '../../../shared/i18n/i18n-context'
import { openExternal } from '../../../shared/native/open-external'
import { ScreenHead } from '../../../shared/navigation/screen-head'
import { frameName, type OrderTarget } from '../../../shared/order/embed'
import { useOrderTicket } from '../../../shared/order/use-order-ticket'
import { useLeave } from '../use-leave'
import { useOrderFrame } from '../use-order-frame'
import { useVisibleBox } from '../use-visible-box'
import { OrderFailed } from './order-failed'
import { OutsideNote } from './outside-note'

/** Наша полоска «назад» с названием, под ней — сайт заведения. */
export function OrderScreen({ target }: { target: OrderTarget }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const frame = useRef<HTMLIFrameElement>(null)
  const { leave, leaving } = useLeave()
  const box = useVisibleBox()
  const ticket = useOrderTicket(target.venueId, target.orderNumber)
  const site = useOrderFrame(target, frame, leave)
  const hidden = leaving || site.phase !== 'shown'

  return (
    <main className="order-screen" style={{ top: box.top, height: box.height }}>
      <ScreenHead title={target.name} back onBack={leave} />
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
                data-hidden={hidden}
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
