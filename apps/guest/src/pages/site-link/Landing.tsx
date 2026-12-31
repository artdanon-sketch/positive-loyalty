import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { SiteLinkCode } from '@positive/contracts'

import { BrandGlyph } from '../../shared/brand-glyph'
import { isNativeApp } from '../../shared/config/platform'
import { useT } from '../../shared/i18n/i18n-context'
import { LanguageSwitch } from '../../shared/i18n/language-switch'
import { useSession } from '../../shared/session/session-context'
import {
  readLinkWay,
  rememberLinkWay,
  rememberSiteLink,
  type LinkWay,
} from '../../shared/site-link/pending-site-link'
import { insideTelegram } from '../../shared/telegram/mini-app'
import { useTelegramBot } from '../../shared/telegram/use-telegram-bot'

import { LinkHead, LinkOver } from './link-parts'
import { androidSiteLinkUrl, telegramSiteLinkUrl, useSiteLinkPeek } from './site-link-api'

/**
 * `/l/<код>` — сюда ведут QR и кнопка «Открыть BonusOK» на сайте (31.12.2026). docs/02, раздел 5.6.17.
 *
 * Камера телефона открывает ссылку в браузере всегда: у программы нет App Links. Поэтому здесь развилка
 * «Где у вас BonusOK?» — Telegram, программа (только Android), браузер. Выбор запоминается на телефоне:
 * со второго раза — сразу туда. `?choose=1` — вернулись сюда, потому что программа не открылась:
 * память не применяем, показываем развилку.
 *
 * В Telegram, в программе и у вошедшего в браузере развилки нет: сразу подтверждение.
 */
export function Page(): ReactElement {
  const { code = '' } = useParams()
  const valid = SiteLinkCode.safeParse(code).success
  const { session } = useSession()
  const here = insideTelegram() || isNativeApp() || session !== null

  if (!valid) return <LinkOver kind="gone" />
  if (here) {
    rememberSiteLink(code)
    return <Navigate to="/link" replace />
  }
  return <Choose code={code} />
}

function Choose({ code }: { code: string }): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const peek = useSiteLinkPeek(code)
  const bot = useTelegramBot()
  const android = /android/i.test(navigator.userAgent)
  const [keep, setKeep] = useState(true)
  const auto = useRef(false)

  const back = `${window.location.origin}/l/${code}?choose=1`
  const go = (way: LinkWay): void => {
    rememberLinkWay(keep ? way : null)
    if (way === 'browser') {
      rememberSiteLink(code)
      void navigate('/link', { replace: true })
    } else if (way === 'telegram' && bot != null) {
      window.location.href = telegramSiteLinkUrl(bot, code)
    } else if (way === 'app') {
      window.location.href = androidSiteLinkUrl(code, back)
    }
  }

  // Память прошлого выбора — один раз, когда известно, куда вести. Устаревший код — без перехода.
  const remembered = params.get('choose') === '1' ? null : readLinkWay()
  const ready = peek.data?.status === 'WAITING' && (remembered !== 'telegram' || bot !== undefined)
  useEffect(() => {
    if (auto.current || !ready || remembered === null) return
    if (remembered === 'app' && !android) return
    if (remembered === 'telegram' && bot === null) return
    auto.current = true
    go(remembered)
    // go и прочее меняются на каждой отрисовке; переход нужен ровно один раз
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  if (peek.error !== null) return <LinkOver kind="gone" />
  if (peek.data !== undefined && peek.data.status !== 'WAITING') {
    return <LinkOver kind={peek.data.status === 'CONFIRMED' ? 'taken' : 'gone'} />
  }

  return (
    <main className="gate link">
      <div className="link__body">
        <LinkHead peek={peek.data} />
        <h1 className="link__title">{t('link.choose.title')}</h1>
        <p className="link__sub">{t('link.choose.sub')}</p>

        <div className="link__ways">
          {bot != null ? (
            <button className="link__way" type="button" onClick={() => go('telegram')}>
              <span className="link__icon link__icon--tg" aria-hidden="true">
                <TelegramPlane />
              </span>
              <span className="link__wayText">
                <b>{t('link.way.telegram')}</b>
                <small>{t('link.way.telegramHint').replace('{bot}', `@${bot}`)}</small>
              </span>
            </button>
          ) : null}
          {android ? (
            <button className="link__way" type="button" onClick={() => go('app')}>
              <span className="link__icon link__icon--app" aria-hidden="true">
                <BrandGlyph />
              </span>
              <span className="link__wayText">
                <b>{t('link.way.app')}</b>
                <small>{t('link.way.appHint')}</small>
              </span>
            </button>
          ) : null}
          <button className="link__way" type="button" onClick={() => go('browser')}>
            <span className="link__icon link__icon--web" aria-hidden="true">
              🌐
            </span>
            <span className="link__wayText">
              <b>{t('link.way.browser')}</b>
              <small>{t('link.way.browserHint')}</small>
            </span>
          </button>
        </div>

        <label className="link__keep">
          <input
            type="checkbox"
            checked={keep}
            onChange={(event) => {
              setKeep(event.target.checked)
            }}
          />
          {t('link.choose.keep')}
        </label>
        <p className="link__note">{t('link.choose.none')}</p>
      </div>
      <footer className="gate__foot">
        <LanguageSwitch />
      </footer>
    </main>
  )
}

function TelegramPlane(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M21.9 4.3 18.7 19.4c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1.1-1 .2-1.5L20.6 2.8c.9-.3 1.6.2 1.3 1.5Z" />
    </svg>
  )
}
