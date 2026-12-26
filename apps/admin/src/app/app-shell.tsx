import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'

import { usePosMe } from '../pages/pos/hooks'
import { useUnanswered } from '../pages/reviews/use-unanswered'
import { useAuth } from '../shared/auth/auth-context'
import { isCashierApp } from '../shared/config/product'
import { fill } from '../shared/format/fill'
import { formatDate } from '../shared/format/format'
import { useNarrow } from '../shared/hooks/use-narrow'
import { useT } from '../shared/i18n'
import type { TranslationKey } from '../shared/i18n'
import { isNativeApp } from '../shared/config/platform'
import { useNetwork, useNetworkAccess } from '../shared/network/use-network'
import { readTabletKey } from '../shared/tablet/tablet-key'
import { LanguageSelect, LanguageSwitch } from '../shared/ui/language-switch'
import { ThemeToggle } from '../shared/ui/theme-toggle'
import { VersionLine } from '../shared/update/version-line'
import { GlobalSearch } from './global-search'
import { NavIcon } from './nav-icon'
import { pagesFor, PHONE_SECTIONS, sectionOf, SECTIONS } from './sections'
import type { Section } from './sections'
import { VenueSwitcher } from './venue-switcher'
import { useShowsAllHere } from './use-shows-all-here'

/**
 * Каркас бэк-офиса: меню и область экрана. docs/03, раздел 1.
 *
 * ВОСЕМЬ РАЗДЕЛОВ (вид «День», выбран владельцем 25.12.2026). На компьютере они
 * слева столбиком, на телефоне четыре главных — внизу под большим пальцем, остальные
 * за «Ещё». Что куда переехало — app/sections.ts.
 *
 * У КАССИРА МЕНЮ НЕТ. Ему доступна одна касса, и колонка с единственным пунктом
 * отняла бы место у экрана, на котором он работает весь день.
 */

const ROLE_LABELS: Readonly<Record<string, TranslationKey>> = {
  OWNER: 'role.owner',
  MANAGER: 'role.manager',
  CASHIER: 'role.cashier',
}

export function AppShell(): ReactElement {
  const subject = useAuth().session?.subject ?? null

  // Либо человек кассир, либо это приложение кассира — в обоих случаях
  // бэк-офиса на экране нет.
  return subject?.role === 'CASHIER' || isCashierApp() ? <TillShell /> : <OfficeShell />
}

function OfficeShell(): ReactElement {
  const t = useT()
  const isNarrow = useNarrow()

  return (
    <div className={isNarrow ? 'app-shell app-shell--phone' : 'app-shell'}>
      <a className="app-shell__skip" href="#main">
        {t('app.skipToContent')}
      </a>

      {isNarrow ? (
        <header className="app-top">
          <VenueSwitcher />
        </header>
      ) : (
        <aside className="app-side">
          <VenueSwitcher />
          <GlobalSearch />
          <nav className="app-nav" aria-label={t('nav.label')}>
            {SECTIONS.map((section) => (
              <SectionLink key={section.key} section={section} />
            ))}
          </nav>
          <Account />
        </aside>
      )}

      <main className="app-main" id="main">
        <OneVenueNote />
        <Outlet />
      </main>

      {isNarrow ? <PhoneNav /> : null}
    </div>
  )
}

/** Смотрели всю сеть и открыли раздел, который у каждого заведения свой, — говорим, чей он. */
function OneVenueNote(): ReactElement | null {
  const t = useT()
  const { showsAll } = useNetwork()
  const isAllHere = useShowsAllHere()
  const venue = usePosMe().data?.venue
  // Подключают телефон ко всем заведениям сразу.
  const isShared = useLocation().pathname === '/connect-app'

  return !showsAll || isAllHere || isShared || venue === undefined ? null : (
    <p className="one-venue">{fill(t('venues.oneHere'), { venue })}</p>
  )
}

function SectionLink({
  section,
  onOpen,
}: {
  section: Section
  onOpen?: () => void
}): ReactElement | null {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const { pathname } = useLocation()
  const page = pagesFor(section, isOwner)[0]
  const { messages } = useUnanswered()

  if (page === undefined) {
    return null
  }

  const isOpen = sectionOf(pathname) === section

  return (
    <Link
      className={isOpen ? 'app-nav__link app-nav__link--active' : 'app-nav__link'}
      // Гость написал — «Общение» открывает сразу переписку: там его ждёт ответ.
      to={section.key === 'reviews' && messages > 0 ? '/reviews?tab=messages' : page.to}
      aria-current={isOpen ? 'page' : undefined}
      onClick={onOpen}
    >
      <NavIcon name={section.icon} />
      <span className="app-nav__name">{t(section.label)}</span>
      {section.key === 'reviews' ? <UnansweredBadge /> : null}
    </Link>
  )
}

/** Сколько гостей ждут ответа. Нуля не бывает: пустая метка — тоже шум. */
function UnansweredBadge(): ReactElement | null {
  const t = useT()
  const { reviews, messages } = useUnanswered()
  const count = reviews + messages

  return count === 0 ? null : (
    <span
      className="app-nav__badge"
      aria-label={fill(t('nav.unanswered'), { n: count })}
      role="img"
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function Account({ onOpen }: { onOpen?: () => void }): ReactElement {
  const t = useT()
  const auth = useAuth()
  const subject = auth.session?.subject ?? null
  const until = useNetworkAccess().data?.until ?? null
  const roleKey = subject === null ? undefined : ROLE_LABELS[subject.role]

  return (
    <div className="app-account">
      {subject === null ? null : (
        <p className="app-account__who">
          <b>{subject.displayName}</b>
          {roleKey === undefined ? null : <span>{t(roleKey)}</span>}
          {until === null ? null : (
            <span>{fill(t('venues.until'), { date: formatDate(until) })}</span>
          )}
        </p>
      )}
      {subject?.role === 'OWNER' ? (
        <Link className="app-account__link" to="/how" onClick={onOpen}>
          {t('how.title')}
        </Link>
      ) : null}
      {until === null || isNativeApp() ? null : (
        <Link className="app-account__link" to="/connect-app" onClick={onOpen}>
          {t('connectApp.link')}
        </Link>
      )}
      <VersionLine />
      <LanguageSwitch />
      <div className="app-account__actions">
        <ThemeToggle />
        <button className="app-account__out" type="button" onClick={auth.logout}>
          {t('auth.logout')}
        </button>
      </div>
    </div>
  )
}

/**
 * Нижнее меню телефона. «Ещё» — лист с остальными разделами, видом и выходом;
 * закрывается переходом, Esc и нажатием мимо.
 */
function PhoneNav(): ReactElement {
  const t = useT()
  const { pathname } = useLocation()
  const [isOpen, setIsOpen] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)

  const rest = SECTIONS.filter((section) => !PHONE_SECTIONS.includes(section.key))
  const isRestOpen = rest.some((section) => section === sectionOf(pathname))

  useEffect(() => {
    if (!isOpen) {
      return
    }

    sheetRef.current?.querySelector('a')?.focus()

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setIsOpen(false)
        moreRef.current?.focus()
      }
    }

    window.addEventListener('keydown', onKey)

    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  const close = (): void => {
    setIsOpen(false)
  }

  return (
    <>
      {isOpen ? (
        <>
          <button
            className="app-more__scrim"
            type="button"
            tabIndex={-1}
            aria-label={t('nav.close')}
            onClick={close}
          />
          <div className="app-more" id="app-more" ref={sheetRef}>
            <nav className="app-nav" aria-label={t('nav.more')}>
              {rest.map((section) => (
                <SectionLink key={section.key} section={section} onOpen={close} />
              ))}
            </nav>
            <Account onOpen={close} />
          </div>
        </>
      ) : null}

      <nav className="app-tabbar" aria-label={t('nav.label')}>
        {SECTIONS.filter((section) => PHONE_SECTIONS.includes(section.key)).map((section) => (
          <SectionLink key={section.key} section={section} onOpen={close} />
        ))}
        <button
          ref={moreRef}
          className={isOpen || isRestOpen ? 'app-nav__link app-nav__link--active' : 'app-nav__link'}
          type="button"
          aria-expanded={isOpen}
          aria-controls="app-more"
          onClick={() => {
            setIsOpen((open) => !open)
          }}
        >
          <NavIcon name="more" />
          <span className="app-nav__name">{t('nav.more')}</span>
        </button>
      </nav>
    </>
  )
}

/**
 * Программа кассира без бэк-офиса вокруг: заведение, кто на смене — и сама касса.
 *
 * Прежняя шапка несла название продукта, пункт «Касса» с единственным адресом и имя в
 * шесть строк: на телефоне они наезжали друг на друга.
 */
function TillShell(): ReactElement {
  const t = useT()
  const auth = useAuth()
  const me = usePosMe()
  const name = auth.session?.subject.displayName ?? ''

  return (
    <div className="app-shell app-shell--till">
      <a className="app-shell__skip" href="#main">
        {t('app.skipToContent')}
      </a>

      <header className="till-top">
        <span className="till-top__venue">{me.data?.venue ?? t('app.brand')}</span>
        <LanguageSelect />
        <ThemeToggle />
        <button className="till-top__who" type="button" onClick={auth.logout}>
          <span className="till-top__name">{name}</span> ·{' '}
          <span>{t(readTabletKey() === null ? 'till.logout' : 'till.change')}</span>
        </button>
      </header>

      <main className="app-main" id="main">
        <Outlet />
      </main>
    </div>
  )
}
