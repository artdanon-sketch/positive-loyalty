import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { FriendVenues } from './components/friend-venues'
import { FriendHistory } from './components/friend-history'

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
const STEPS = ['friends.step.share', 'friends.step.join', 'friends.step.buy'] as const

export function Page(): ReactElement {
  const t = useT()
  const [tab, setTab] = useState<'venues' | 'history'>('venues')

  return (
    <main className="card screen">
      <ScreenHead title={t('nav.friends')} />

      <section className="friends-hero" aria-labelledby="friends-how">
        <h2 className="friends-hero__title" id="friends-how">
          {t('friends.hero.title')}
        </h2>
        <ol className="friends-hero__steps">
          {STEPS.map((key, index) => (
            <li key={key}>
              <span className="friends-hero__num" aria-hidden="true">
                {index + 1}
              </span>
              {t(key)}
            </li>
          ))}
        </ol>
      </section>

      <div className="tabs" role="tablist" aria-label={t('nav.friends')}>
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
