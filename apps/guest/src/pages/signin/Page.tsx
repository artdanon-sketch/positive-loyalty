import { useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'

import { ServerSetting } from '../../shared/config/server-setting'
import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { LanguageSwitch } from '../../shared/i18n/language-switch'
import { readInvite } from '../../shared/invite/pending-invite'
import { useSession } from '../../shared/session/session-context'
import { VenueFace } from '../../shared/venue/venue-face'
import { useInvitePreview } from '../card/hooks'

import { gateText } from './gate-text'
import { useOpenWays } from './open-ways'
import { SignInWays } from './sign-in-ways'
import { VenueRow } from './venue-row'

/**
 * Первый экран. docs/02, раздел 2.6.1 · макеты утвердил владелец 16.12.2026: «да, делай
 * приложение по этим макетам».
 *
 * ЗА ДВЕ-ТРИ СЕКУНДЫ — ЧТО ПОЛУЧУ И КУДА НАЖАТЬ. Пришёл по ссылке друга или табличке —
 * сначала лицо заведения и его подарок; без ссылки — что это за карта и чьи заведения. Одна
 * главная кнопка, остальное слабее под ней.
 *
 * ЯЗЫК — ПО ТЕЛЕФОНУ (`getInitialLocale`), сменить можно мелко внизу. Цвет и тема — в профиле:
 * выбирать оформление карты, которой ещё нет, незачем.
 */
export function Page(): ReactElement {
  const t = useT()
  const format = useFormat()
  const { session } = useSession()
  const [pending] = useState(readInvite)
  // Приглашение блогеру — не «вас зовут в гости»: ни лица заведения, ни подарка.
  const invite = pending?.kind === 'partner' ? null : pending
  const preview = useInvitePreview(invite)
  const open = useOpenWays(pending)
  const [serverOpen, setServerOpen] = useState(false)
  const pressTimer = useRef<number | null>(null)

  if (session !== null) {
    return <Navigate to="/" replace />
  }

  // «Адрес сервера» — только после долгого нажатия на шапку (22.11.2026): гостю поле не
  // нужно, а нам на ноутбуке и стенде — да. См. ServerSetting.
  const startPress = (): void => {
    pressTimer.current = window.setTimeout(() => {
      setServerOpen(true)
    }, 1500)
  }
  const endPress = (): void => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  // Ссылка не действует или сеть пропала — обычный вход: он работает и без заведения, а
  // объяснит отказ ответ «вы вступили» на карте. Пока ждём ответа, место под шапку занято.
  const venue = preview.data
  const text = venue === undefined ? null : gateText(venue, t, format)
  const waiting = invite !== null && preview.isPending
  const telegramLabel =
    text?.gift === true
      ? 'gate.telegram.gift'
      : invite === null
        ? 'signin.telegram.button'
        : 'open.telegram'

  return (
    <main className="gate">
      <div
        className="gate__top"
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onContextMenu={(event) => {
          event.preventDefault()
        }}
      >
        {venue !== undefined ? (
          <VenueFace
            className="gate__face"
            brand={venue.brand}
            name={venue.brandName}
            tenantId={venue.tenantId}
          />
        ) : waiting ? (
          <div className="gate__face gate__face--empty" />
        ) : (
          <VenueRow />
        )}
      </div>

      <div className="gate__body">
        {text !== null ? (
          <section className="gate__gift" aria-label={t('invite.claim.label')}>
            <h1 className={text.big === null ? 'gate__title' : 'gate__lead'}>{text.lead}</h1>
            {text.big === null ? null : (
              <p className="gate__big" data-numeric="">
                {text.big}
              </p>
            )}
            <p className="gate__sub">{text.sub}</p>
          </section>
        ) : waiting ? (
          <div className="gate__gift" />
        ) : (
          <>
            <h1 className="gate__title">{t('signin.title')}</h1>
            <p className="gate__sub">{t('gate.sub.generic')}</p>
          </>
        )}

        {serverOpen ? <ServerSetting initiallyOpen /> : null}

        <SignInWays open={open} invited={invite !== null} telegramLabel={t(telegramLabel)} />
      </div>

      <footer className="gate__foot">
        <LanguageSwitch />
      </footer>
    </main>
  )
}
