import type { ReactElement, ReactNode } from 'react'
import type { PointsIntent, WalletMembership, WalletVoucher } from '@positive/contracts'

import { useT } from '../../shared/i18n/i18n-context'
import { ActiveOrder } from './components/active-order'
import { BirthdayPrompt } from './components/birthday-prompt'
import { CardHeader } from './components/card-header'
import { CardLoading } from './components/card-loading'
import { CodeSheet } from './components/code-sheet'
import { EarnedStrip } from './components/earned-strip'
import { HeadButtons } from './components/head-buttons'
import { HomeTiles } from './components/home-tiles'
import { InviteClaim } from './components/invite-claim'
import { NeighbourGifts } from './components/neighbour-gifts'
import { NewVenuesStrip } from './components/new-venues-strip'
import { OrderLink } from './components/order-link'
import { PromoList } from './components/promo-list'
import { ReviewPrompt } from './components/review-prompt'
import { RewardsList } from './components/rewards-list'
import { SpecialOffer } from './components/special-offer'
import { VenueBotInviteButton } from './components/venue-bot-invite'
import { EmptyVenueCard, VenueCard } from './components/venue-card'
import { VenuePerks } from './components/venue-perks'
import { VenuePartner } from './components/venue-partner'
import { VenueSwitch } from './components/venue-switch'
import { VenueTop } from './components/venue-top'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { SavingsCard } from '../profile/savings-card'
import { useSelectedVenue, useVenuePage, useWallet } from './hooks'
import { sharedVenueNames } from './shared-points'
import { plainVouchers, venueSpecial } from './special-offers'

/**
 * Главная — страница заведения. docs/02, раздел 2.1 · макет 3 утвердил владелец 16.12.2026:
 * «да, делай приложение по этим макетам». Вид — прежний «гибрид A+C» (12.12.2026).
 *
 * СВЕРХУ ВНИЗ: лицо заведения с выбором поверх него, карта с баллами и КОДОМ ДЛЯ КАССЫ
 * сразу, «Меню и доставка», статус и ближайший подарок, друзья. Гость открывает её у
 * стойки: баланс и код — под пальцем, без единого нажатия.
 *
 * НИЖЕ ПЕРВОГО ЭКРАНА — «Мои карты · Подарки · Сканер», лента «Начислили», день рождения,
 * отзыв, промо, «Новые заведения», «Сэкономили». Остальное — на своих экранах меню.
 *
 * Ответ на приглашение друга — над картой: гость пришёл по ссылке и ждёт
 * подтверждения, что ссылка сработала.
 */
export function Page(): ReactElement {
  const wallet = useWallet()
  const trouble = useTrouble(wallet)
  const memberships = wallet.data?.memberships ?? []
  const [selected, select] = useSelectedVenue(memberships)

  return (
    <main className="card">
      {selected === null ? (
        <CardHeader />
      ) : (
        <SelectedTop key={selected.tenantId} membership={selected}>
          <VenueSwitch memberships={memberships} selected={selected.tenantId} onSelect={select} />
          <HeadButtons />
        </SelectedTop>
      )}

      <InviteClaim onPartner={select} />
      <ActiveOrder />

      {trouble !== null ? (
        <Trouble
          error={trouble}
          onRetry={() => {
            void wallet.refetch()
          }}
        />
      ) : wallet.data === undefined ? (
        <CardLoading />
      ) : (
        <>
          <div className="card__first">
            {selected === null ? (
              <>
                <EmptyVenueCard />
                <CodeSheet />
              </>
            ) : (
              // key — чтобы кнопка бота не переезжала к соседнему заведению.
              <SelectedVenue
                key={selected.tenantId}
                membership={selected}
                sharedWith={sharedVenueNames(memberships, selected.tenantId)}
                intent={wallet.data.pointsIntent}
                vouchers={wallet.data.vouchers}
              />
            )}
          </div>

          <HomeTiles cards={memberships.length} gifts={wallet.data.vouchers.length} />
          <EarnedStrip />

          {/* День рождения и оценка визита — ниже карты и плиток: вопрос задаётся один
              раз и не должен отодвигать код для кассы. Без заведений спрашивать не о чем. */}
          {memberships.length > 0 ? (
            <>
              <BirthdayPrompt />
              <ReviewPrompt />
            </>
          ) : null}
          <PromoList />
          <NewVenuesStrip />
          <SavingsCard hideZero />
        </>
      )}
    </main>
  )
}

function SelectedTop({
  membership,
  children,
}: {
  membership: WalletMembership
  children: ReactNode
}): ReactElement {
  const page = useVenuePage(membership.tenantId)

  return (
    <VenueTop membership={membership} page={page.face}>
      {children}
    </VenueTop>
  )
}

function SelectedVenue({
  membership,
  sharedWith,
  intent,
  vouchers,
}: {
  membership: WalletMembership
  sharedWith: string | null
  intent: PointsIntent | null | undefined
  vouchers: readonly WalletVoucher[]
}): ReactElement {
  const t = useT()
  const { tenantId, orderUrl } = membership
  const { face: page } = useVenuePage(tenantId)
  const special = venueSpecial(vouchers, tenantId)
  // У спецпредложения своя карточка — плиткой и «От соседей» второй раз не показываем.
  const gifts = plainVouchers(vouchers, special?.grantId)

  return (
    <>
      <VenueCard membership={membership} page={page} sharedWith={sharedWith} intent={intent} />
      {special === null ? null : (
        <SpecialOffer key={special.grantId} voucher={special} tenantId={tenantId} />
      )}
      {/* Сайт заведения — если оно его задало. */}
      {orderUrl ? (
        <OrderLink
          main
          label={t(page?.vertical === 'RESTAURANT' ? 'order.menu' : 'order.action')}
          url={orderUrl}
          venueId={tenantId}
        />
      ) : null}
      <NeighbourGifts tenantId={tenantId} vouchers={gifts} />
      <VenuePerks membership={membership} page={page} vouchers={gifts} />
      {membership.partner === true ? <VenuePartner tenantId={tenantId} /> : null}
      <RewardsList membership={membership} />
      <VenueBotInviteButton tenantId={tenantId} available={membership.venueBot} />
    </>
  )
}
