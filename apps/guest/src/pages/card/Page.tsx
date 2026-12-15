import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { useSession } from '../../shared/session/session-context'
import { SkinPicker } from '../../shared/theme/theme-toggle'
import { BirthdayPrompt } from './components/birthday-prompt'
import { CardError } from './components/card-error'
import { CardHeader } from './components/card-header'
import { CardLoading } from './components/card-loading'
import { CodeSheet } from './components/code-sheet'
import { HistoryList } from './components/history-list'
import { InstallCard } from './components/install-card'
import { InviteClaim } from './components/invite-claim'
import { NeighbourGifts } from './components/neighbour-gifts'
import { NotifyCard } from './components/notify-card'
import { ProfileCard } from './components/profile-card'
import { PromoList } from './components/promo-list'
import { ReviewPrompt } from './components/review-prompt'
import { ReviewReplies } from './components/review-replies'
import { RewardsList } from './components/rewards-list'
import { VenueBotInviteButton } from './components/venue-bot-invite'
import { EmptyVenueCard, VenueCard } from './components/venue-card'
import { VenueMessage } from './components/venue-message'
import { VenueNews } from './components/venue-news'
import { VenuePerks } from './components/venue-perks'
import { VenuePartner } from './components/venue-partner'
import { VenueSwitch } from './components/venue-switch'
import { VoucherList } from './components/voucher-list'
import { forgetSelectedVenue, useSelectedVenue, useWallet } from './hooks'

/**
 * Карта гостя. docs/02, раздел 2.1 · вид «гибрид A+C» (владелец, 12.12.2026:
 * «Да, делаем так»; макет — `loyalty-redesign/Карта гостя — гибрид A+C`).
 *
 * ПЕРВЫЙ ЭКРАН — ОДНО ЗАВЕДЕНИЕ. Переключатель сверху, карта в цвете заведения,
 * под ней кнопка «Показать код на кассе», ближайший подарок, друзья и промокод,
 * лента «За баллы». Гость открывает карту у стойки: баланс и код — под пальцем.
 *
 * НИЖЕ ПЕРВОГО ЭКРАНА — всё, что было и работало: подарки с кодами, день
 * рождения, отзыв, новости, сообщения заведению, промо, история, «О себе»,
 * установка и уведомления. Порядок прежний: сначала то, что нужно у стойки.
 *
 * Ответ на приглашение друга — над всем: гость пришёл по ссылке и ждёт
 * подтверждения, что ссылка сработала.
 */
export function Page(): ReactElement {
  const t = useT()
  const session = useSession()
  const wallet = useWallet()
  const memberships = wallet.data?.memberships ?? []
  const [selected, select] = useSelectedVenue(memberships)

  return (
    <main className="card">
      <CardHeader />

      <InviteClaim />

      {wallet.isPending ? (
        <CardLoading />
      ) : wallet.isError ? (
        <CardError
          message={wallet.error.message}
          onRetry={() => {
            void wallet.refetch()
          }}
        />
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

          {/* Подарки с кодами — все, а не только выбранного заведения: партнёрский
              подарок действует там, где гость ещё не бывал, и в переключателе его нет. */}
          {wallet.data.vouchers.length > 0 ? <VoucherList vouchers={wallet.data.vouchers} /> : null}

          {/* День рождения — после подарков: вопрос задаётся один раз и не должен
              отодвигать код для кассы. Без заведений спрашивать не о чем. */}
          {memberships.length > 0 ? <BirthdayPrompt /> : null}

          {/* Оценка визита и ответы заведений — ниже подарков и дня рождения:
              гость у стойки сначала показывает код, отзыв пишет потом. */}
          {memberships.length > 0 ? <ReviewPrompt /> : null}
          <ReviewReplies />
          <VenueNews />
          <VenueMessage memberships={memberships} />
          <PromoList />
          <HistoryList />
          <ProfileCard />
          <InstallCard />
          <NotifyCard />
        </>
      )}

      <footer className="card__foot">
        {/* Скин меняет фон и акценты приложения, а не цвет карты заведения —
            так и подписан (ревью вида A+C). Выбор хранится как прежде. */}
        <div className="card__look">
          <span aria-hidden="true">{t('app.skin.title')}</span>
          <SkinPicker />
        </div>
        <button
          className="card__signout"
          type="button"
          onClick={() => {
            forgetSelectedVenue()
            session.signOut()
          }}
        >
          {t('card.signOut')}
        </button>
      </footer>
    </main>
  )
}
