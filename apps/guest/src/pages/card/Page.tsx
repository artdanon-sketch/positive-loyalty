import type { ReactElement } from 'react'

import { ActiveOrder } from './components/active-order'
import { BirthdayPrompt } from './components/birthday-prompt'
import { CardHeader } from './components/card-header'
import { CardLoading } from './components/card-loading'
import { CodeSheet } from './components/code-sheet'
import { EarnedStrip } from './components/earned-strip'
import { HomeTiles } from './components/home-tiles'
import { InviteClaim } from './components/invite-claim'
import { NeighbourGifts } from './components/neighbour-gifts'
import { NewVenuesStrip } from './components/new-venues-strip'
import { PromoList } from './components/promo-list'
import { ReviewPrompt } from './components/review-prompt'
import { RewardsList } from './components/rewards-list'
import { VenueBotInviteButton } from './components/venue-bot-invite'
import { EmptyVenueCard, VenueCard } from './components/venue-card'
import { VenuePerks } from './components/venue-perks'
import { VenuePartner } from './components/venue-partner'
import { VenueSwitch } from './components/venue-switch'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { SavingsCard } from '../profile/savings-card'
import { useSelectedVenue, useWallet } from './hooks'

/**
 * Карта гостя. docs/02, раздел 2.1 · вид «гибрид A+C» (владелец, 12.12.2026:
 * «Да, делаем так»; макет — `loyalty-redesign/Карта гостя — гибрид A+C`).
 *
 * ПЕРВЫЙ ЭКРАН — ОДНО ЗАВЕДЕНИЕ. Переключатель сверху, карта в цвете заведения,
 * под ней кнопка «Показать код на кассе», ближайший подарок, друзья и промокод,
 * лента «За баллы». Гость открывает карту у стойки: баланс и код — под пальцем.
 *
 * НИЖЕ ПЕРВОГО ЭКРАНА (с 16.12.2026, по образцу UDS — владелец: «не хуже, а лучше и
 * удобнее, с тем же набором функций»): плитки «Мои карты · Подарки · Сканер», лента
 * «Начислили», день рождения, отзыв, промо, «Новые заведения» и «Сэкономили». Остальное
 * переехало на свои экраны нижнего меню: новости и подарки с кодами — в «Уведомления»
 * (колокольчик), сообщения, история, «О себе», установка, оформление и выход — в
 * «Профиль». Главная больше не лента из пятнадцати блоков.
 *
 * Ответ на приглашение друга — над всем: гость пришёл по ссылке и ждёт
 * подтверждения, что ссылка сработала.
 */
export function Page(): ReactElement {
  const wallet = useWallet()
  const trouble = useTrouble(wallet)
  const memberships = wallet.data?.memberships ?? []
  const [selected, select] = useSelectedVenue(memberships)

  return (
    <main className="card">
      <CardHeader />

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
            <VenueSwitch
              memberships={memberships}
              selected={selected?.tenantId ?? ''}
              onSelect={select}
            />
            {selected === null ? <EmptyVenueCard /> : <VenueCard membership={selected} />}
            <CodeSheet />
            {selected === null ? null : (
              // key — чтобы раскрытое приглашение и кнопка бота не переезжали
              // к соседнему заведению при переключении.
              <div className="card__venueExtras" key={selected.tenantId}>
                <NeighbourGifts tenantId={selected.tenantId} vouchers={wallet.data.vouchers} />
                <VenuePerks membership={selected} vouchers={wallet.data.vouchers} />
                {selected.partner === true ? <VenuePartner tenantId={selected.tenantId} /> : null}
                <RewardsList membership={selected} />
                <VenueBotInviteButton tenantId={selected.tenantId} available={selected.venueBot} />
              </div>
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
