import { useEffect } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import type { VenuePage, WalletMembership } from '@positive/contracts'
import { Link, Navigate } from 'react-router-dom'

import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useVenueLook } from '../../shared/venue/venue-look'
import { CardLoading } from '../card/components/card-loading'
import { CodeSheet } from '../card/components/code-sheet'
import { GiftArt } from '../card/components/gift-art'
import { useGuestCatalog, useSelectedVenue, useVenuePage, useWallet } from '../card/hooks'
import { nearestGift, venueGifts } from '../card/nearest-gift'
import { sharedVenueNames } from '../card/shared-points'
import { venueTone } from '../card/venue-tone'
import { hasPoints } from '../../shared/venue/visits'

/** Чек для примера: 600 ฿. */
const SAMPLE = 60_000

/**
 * «Как потратить баллы». Владелец 25.12.2026: «добавь инструкцию как потратить».
 *
 * ТРИ ШАГА У СТОЙКИ, ПРИМЕР С ДОЛЕЙ ИМЕННО ЭТОГО ЗАВЕДЕНИЯ И КНОПКА С КОДОМ. Доля — с сервера;
 * не пришла — примера нет, шаги остаются.
 */
export function Page(): ReactElement {
  const wallet = useWallet()
  const trouble = useTrouble(wallet)
  const memberships = wallet.data?.memberships ?? []
  const [selected] = useSelectedVenue(memberships)

  if (wallet.data === undefined) {
    return (
      <main className="card screen">
        {trouble === null ? (
          <CardLoading />
        ) : (
          <Trouble
            error={trouble}
            onRetry={() => {
              void wallet.refetch()
            }}
          />
        )}
      </main>
    )
  }

  // Открыли адрес без единого заведения или там, где баллов нет, — тратить нечего.
  return selected === null || !hasPoints(selected) ? (
    <Navigate to="/" replace />
  ) : (
    <Spend
      membership={selected}
      venues={sharedVenueNames(memberships, selected.tenantId) ?? selected.brandName}
      choosing={wallet.data.pointsIntent !== undefined}
    />
  )
}

function Spend({
  membership,
  venues,
  choosing,
}: {
  membership: WalletMembership
  venues: string
  /** Под кодом есть «Коплю / Трачу»; сервер старше — баллы просят словами. */
  choosing: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const { tenantId, points } = membership
  const page = useVenuePage(tenantId)
  const catalog = useGuestCatalog()
  useVenueLook(venueTone(tenantId), page.face?.brand.color ?? null)
  // С главной сюда приходят и с прокрученного места, а шаги начинаются сверху.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  const terms = page.data
  const gift = catalog.isSuccess ? nearestGift(venueGifts(catalog.data.items, tenantId)) : null
  const choose = {
    title: t(choosing ? 'spend.choose' : 'spend.say'),
    text: t('spend.chooseText'),
  }
  const show = { title: t('spend.show'), text: t('spend.showText') }

  return (
    <main className="card screen spend">
      <ScreenHead title={t('spend.title')} back />

      <section className="spend__rate">
        <b>{t('spend.rate').replace('{amount}', format.bahtShort(100))}</b>
        <p>
          {t('spend.have').replace('{points}', format.points(points)).replace('{venues}', venues)}
        </p>
      </section>

      {terms?.redeemRate === 0 ? (
        <p className="spend__no">{t('spend.no').replace('{venue}', membership.brandName)}</p>
      ) : (
        <>
          <ol className="spend__steps">
            {(choosing ? [choose, show] : [show, choose])
              .concat({ title: t('spend.pay'), text: t('spend.payText') })
              .map((step) => (
                <li key={step.title}>
                  <div>
                    <b>{step.title}</b>
                    <p>{step.text}</p>
                  </div>
                </li>
              ))}
          </ol>
          {terms === undefined ? null : <Sample terms={terms} />}
        </>
      )}

      {gift === null ? null : (
        <Link className="spend__gift" to={`/gift/${gift.id}`}>
          <GiftArt gift={gift} />
          <span>
            <b>{t('spend.gift')}</b>
            <span>{t('spend.giftText')}</span>
          </span>
        </Link>
      )}

      <CodeSheet venueId={tenantId} />
    </main>
  )
}

/** Полоска чека: сколько закроют баллы и сколько останется деньгами. */
function Sample({ terms: { redeemRate } }: { terms: VenuePage }): ReactElement {
  const t = useT()
  const format = useFormat()
  const byPoints = Math.round((SAMPLE * redeemRate) / 100)
  const byMoney = SAMPLE - byPoints

  return (
    <section className="spend__sample">
      <h2>{t('spend.upTo').replace('{n}', format.percent(redeemRate))}</h2>
      <div
        className="spend__bar"
        style={{ '--share': `${String(redeemRate)}%` } as CSSProperties}
        aria-hidden="true"
      >
        <span />
        <span />
      </div>
      <p>
        {t(byMoney === 0 ? 'spend.sampleAll' : 'spend.sample')
          .replace('{total}', format.bahtShort(SAMPLE))
          .replace('{points}', format.points(byPoints))
          .replace('{money}', format.bahtShort(byMoney))}
      </p>
    </section>
  )
}
