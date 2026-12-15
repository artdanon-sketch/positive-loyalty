import { useState } from 'react'
import type { ReactElement } from 'react'
import type { DirectoryVenue, WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useLocale, useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { VenueInvite } from '../card/components/venue-invite'
import { useHistory, useVenueDirectory, useWallet } from '../card/hooks'
import { historyLabel, signedPoints } from '../card/history-labels'
import { nameInitial, toneStyle, venueTone } from '../card/venue-tone'

/**
 * «Друзья» — пригласить друга во все заведения с одного экрана (у UDS — «Рекомендации»).
 * docs/02, раздел 2.5.
 *
 * СВЕРХУ — КАК ЭТО РАБОТАЕТ, тремя шагами: поделился → друг вступил и получил подарок →
 * друг купил, бонус тебе. Без схемы «+50 вам» читается как реклама, а не как обещание.
 *
 * ПО ЗАВЕДЕНИЯМ — ЧТО ПОЛУЧИТ КАЖДЫЙ. «Вам» — разовая награда заведения (`inviteReward`,
 * решает сервер), «другу» — приветственный подарок нового гостя из «Заведений».
 * Процент с покупок друзей — уже внутри раскрытого приглашения: его знает только
 * запрос кода, а заводить код каждому заведению при открытии вкладки незачем
 * (тот же довод, что у кнопки на карте, ревью вида A+C).
 *
 * Только заведения, где приглашение что-то даёт (`inviteReward !== null`): остальные
 * обещали бы пустоту.
 *
 * «ИСТОРИЯ» — начисления за друзей: та же лента истории с фильтром сервера FRIENDS.
 */
export function Page(): ReactElement {
  const t = useT()
  const [tab, setTab] = useState<'venues' | 'history'>('venues')

  return (
    <main className="card screen">
      <ScreenHead title={t('friendsTab.title')} />

      <section className="friends-hero" aria-labelledby="friends-how">
        <h2 className="friends-hero__title" id="friends-how">
          {t('friends.hero.title')}
        </h2>
        <ol className="friends-hero__steps">
          <li>
            <span className="friends-hero__num" aria-hidden="true">
              1
            </span>
            {t('friends.step.share')}
          </li>
          <li>
            <span className="friends-hero__num" aria-hidden="true">
              2
            </span>
            {t('friends.step.join')}
          </li>
          <li>
            <span className="friends-hero__num" aria-hidden="true">
              3
            </span>
            {t('friends.step.buy')}
          </li>
        </ol>
      </section>

      <div className="tabs" role="tablist" aria-label={t('friendsTab.title')}>
        {(['venues', 'history'] as const).map((value) => (
          <button
            key={value}
            className={`tabs__tab${tab === value ? ' tabs__tab--on' : ''}`}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setTab(value)
            }}
          >
            {t(value === 'venues' ? 'friends.tab.venues' : 'friends.tab.history')}
          </button>
        ))}
      </div>

      {tab === 'venues' ? <FriendVenues /> : <FriendHistory />}
    </main>
  )
}

function FriendVenues(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const directory = useVenueDirectory()
  const invitable = (wallet.data?.memberships ?? []).filter((m) => m.inviteReward !== null)

  if (wallet.isSuccess && invitable.length === 0) {
    return (
      <section className="card__state">
        <h2 className="card__stateTitle">{t('friends.empty.title')}</h2>
        <p className="card__stateHint">{t('friends.empty.text')}</p>
        <Link className="row-button" to="/venues">
          {t('cards.empty.action')}
        </Link>
      </section>
    )
  }

  return (
    <ul className="friend-venues">
      {invitable.map((membership) => (
        <li key={membership.tenantId}>
          <FriendVenue
            membership={membership}
            venue={directory.data?.items.find((v) => v.tenantId === membership.tenantId)}
          />
        </li>
      ))}
    </ul>
  )
}

function FriendVenue({
  membership,
  venue,
}: {
  membership: WalletMembership
  venue: DirectoryVenue | undefined
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const [open, setOpen] = useState(false)
  const you = membership.inviteReward ?? 0

  return (
    <section className="friend-venue" aria-label={membership.brandName}>
      <div className="friend-venue__top">
        <span
          className="op__logo"
          style={toneStyle(venueTone(membership.tenantId))}
          aria-hidden="true"
        >
          {nameInitial(membership.brandName)}
        </span>
        <b className="friend-venue__name">{membership.brandName}</b>
        <button
          className="friend-venue__share"
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {t('friends.share')}
        </button>
      </div>
      <div className="friend-venue__pills">
        {you > 0 ? (
          <span className="pill pill--good">
            {t('friends.you').replace('{amount}', format.pointsNumber(you))}
          </span>
        ) : (
          <span className="pill pill--good">{t('friends.youPercent')}</span>
        )}
        {venue?.welcome == null ? null : (
          <span className="pill pill--violet">
            {t('friends.friend').replace('{amount}', format.pointsNumber(venue.welcome.amount))}
          </span>
        )}
      </div>
      {open ? (
        <VenueInvite
          membership={membership}
          onClose={() => {
            setOpen(false)
          }}
        />
      ) : null}
    </section>
  )
}

/** Записи за друзей — фильтр сервера FRIENDS, последние двадцать. */
function FriendHistory(): ReactElement {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const history = useHistory(0, { group: 'FRIENDS' })
  const items = history.data?.items ?? []

  if (history.isPending) {
    return (
      <p className="history__hint" role="status">
        {t('history.loading')}
      </p>
    )
  }

  if (items.length === 0) {
    return <p className="history__hint">{t('friends.history.empty')}</p>
  }

  return (
    <ul className="ops__list">
      {items.map((entry) => (
        <li className="op" key={entry.id}>
          <span
            className="op__logo"
            style={toneStyle(venueTone(entry.tenantId))}
            aria-hidden="true"
          >
            {nameInitial(entry.venue)}
          </span>
          <span className="op__main">
            <b className="op__venue">{entry.venue}</b>
            <span className="op__label">{`${historyLabel(entry, t)} · ${format.date(entry.at)}`}</span>
          </span>
          <b className="op__points" data-numeric="">
            {signedPoints(entry.points, locale)}
          </b>
        </li>
      ))}
    </ul>
  )
}
