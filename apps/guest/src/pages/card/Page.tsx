import type { ReactElement, ReactNode } from 'react'
import type { WalletMembership, WalletVoucher } from '@positive/contracts'
import { Navigate } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { ActiveOrder } from './components/active-order'
import { BirthdayPrompt } from './components/birthday-prompt'
import { CardHeader } from './components/card-header'
import { CardLoading } from './components/card-loading'
import { CodeSheet } from './components/code-sheet'
import { EarnedStrip } from './components/earned-strip'
import { HeadButtons } from './components/head-buttons'
import { InviteClaim } from './components/invite-claim'
import { MovedBot } from './components/moved-bot'
import { NeighbourGifts } from './components/neighbour-gifts'
import { NewVenuesStrip } from './components/new-venues-strip'
import { OrderLink } from './components/order-link'
import { PromoList } from './components/promo-list'
import { ReviewPrompt } from './components/review-prompt'
import { RewardsList } from './components/rewards-list'
import { SpecialOffer } from './components/special-offer'
import { VenueBotInviteButton } from './components/venue-bot-invite'
import { EmptyVenueCard, VenueCard } from './components/venue-card'
import { VenuePerks, VoucherTile } from './components/venue-perks'
import { VenuePartner } from './components/venue-partner'
import { VenueSwitch } from './components/venue-switch'
import { VenueAbout, VenueTop } from './components/venue-top'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { giftWaiting } from '../../shared/invite/pending-gift'
import { useVenueLook } from '../../shared/venue/venue-look'
import { SavingsCard } from '../profile/savings-card'
import { PromoCodeTile } from '../promo-codes/components/promo-code-tile'
import { useGiftsOnly } from '../promo-codes/hooks'
import { useSelectedVenue, useVenuePage, useVisitCard, useWallet } from './hooks'
import { otherSharedNames } from './shared-points'
import { plainVouchers, venueSpecial } from './special-offers'
import { SurveyCard } from './survey/survey-card'
import { venueTone } from './venue-tone'
import { hasPoints } from '../../shared/venue/visits'
import { VisitCard } from './components/visit-card'

/**
 * Главная — страница заведения. docs/02, раздел 2.1. Вид выбрал владелец 25.12.2026 из пяти
 * вариантов: «Витрина нравится, Вечерний зал нравится, Мозаика нравится».
 *
 * СВЕРХУ ВНИЗ: фото заведения с выбором поверх него, лист с баллами и кнопкой «Показать
 * код на кассе», «Меню и доставка», подарки за баллы, статус и друзья.
 *
 * НИЖЕ ПЕРВОГО ЭКРАНА — рейтинг и адрес, лента «Начислили», день рождения,
 * отзыв, промо, «Новые заведения», «Сэкономили». Остальное — на своих экранах меню.
 *
 * Ответ на приглашение друга — над картой: гость пришёл по ссылке и ждёт
 * подтверждения, что ссылка сработала.
 */
export function Page(): ReactElement {
  // Подарок по ссылке владельца забирает страница промокодов: там же виден и сам код.
  return giftWaiting() ? <Navigate to="/promo-codes" replace /> : <Home />
}

function Home(): ReactElement {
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

      <div className={selected === null ? 'home-plain' : 'home-sheet'}>
        <InviteClaim onPartner={select} />
        <MovedBot />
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
                  <CodeSheet venueId={null} />
                </>
              ) : (
                // key — чтобы кнопка бота не переезжала к соседнему заведению.
                <SelectedVenue
                  key={selected.tenantId}
                  membership={selected}
                  only={memberships.length === 1}
                  sharedWith={otherSharedNames(memberships, selected.tenantId)}
                  vouchers={wallet.data.vouchers}
                />
              )}
            </div>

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
      </div>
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
  useVenueLook(venueTone(membership.tenantId), page.face?.brand.color ?? null)

  return (
    <VenueTop membership={membership} page={page.face}>
      {children}
    </VenueTop>
  )
}

function SelectedVenue({
  membership,
  only,
  sharedWith,
  vouchers,
}: {
  membership: WalletMembership
  /** Заведение у гостя одно: чипа с названием нет. */
  only: boolean
  sharedWith: string | null
  vouchers: readonly WalletVoucher[]
}): ReactElement {
  const t = useT()
  const { tenantId, orderUrl } = membership
  // Вывеску помним с прошлого раза, ставки гостя — только с сервера.
  const { face: page, data: terms } = useVenuePage(tenantId)
  const special = venueSpecial(vouchers, tenantId)
  const visits = useVisitCard(tenantId)
  // Из кошелька — он уже здесь: по ответу карточки «0 баллов» успевали мелькнуть.
  const withPoints = hasPoints(membership)
  // У спецпредложения своя карточка — плиткой и «От соседей» второй раз не показываем.
  const gifts = plainVouchers(useGiftsOnly(vouchers), special?.grantId)
  const own = gifts.filter((voucher) => voucher.tenantId === tenantId)
  const pictured = page?.brand.logo != null || page?.brand.cover != null

  return (
    <>
      <VenueCard
        membership={membership}
        terms={terms}
        titled={only && pictured}
        sharedWith={sharedWith}
        withPoints={withPoints}
      />
      {visits === null ? null : <VisitCard card={visits} />}
      <SurveyCard tenantId={tenantId} />
      {special === null ? null : (
        <SpecialOffer key={special.grantId} voucher={special} tenantId={tenantId} />
      )}
      {/* Сайт заведения — если оно его задало. */}
      {orderUrl ? (
        <OrderLink
          main
          label={t(page?.vertical === 'RESTAURANT' ? 'order.menu' : 'order.action')}
          name={membership.brandName}
          url={orderUrl}
          venueId={tenantId}
        />
      ) : null}
      <PromoCodeTile />
      <NeighbourGifts tenantId={tenantId} vouchers={gifts} />
      {own.length > 0 ? <VoucherTile vouchers={own} /> : null}
      {/* Подарки за баллы, статус и друзья — про баллы. */}
      {withPoints ? (
        <>
          <RewardsList membership={membership} />
          <VenuePerks membership={membership} terms={terms} />
        </>
      ) : null}
      {membership.partner === true ? <VenuePartner tenantId={tenantId} /> : null}
      <VenueAbout brandName={membership.brandName} page={page} />
      <VenueBotInviteButton tenantId={tenantId} available={membership.venueBot} />
    </>
  )
}
