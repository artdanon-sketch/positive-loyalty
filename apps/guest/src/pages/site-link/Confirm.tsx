import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { SiteLinkConfirmed } from '@positive/contracts'
import { Link, Navigate } from 'react-router-dom'

import { ApiError } from '../../shared/api/api-client'
import { BrandGlyph } from '../../shared/brand-glyph'
import { isNativeApp } from '../../shared/config/platform'
import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { LanguageSwitch } from '../../shared/i18n/language-switch'
import { clearSiteLink, readSiteLink } from '../../shared/site-link/pending-site-link'
import { openExternal } from '../../shared/native/open-external'
import { insideTelegram, telegramOpenLink } from '../../shared/telegram/mini-app'

import { LinkHead, LinkOver } from './link-parts'
import { useConfirmSiteLink, useDeclineSiteLink, useSiteLinkPeek } from './site-link-api'

/**
 * `/link` — «Подключить карту к заказу?» (31.12.2026). docs/02, раздел 5.6.13. Гость уже вошёл: код взят
 * из памяти (`pending-site-link.ts`), куда его положили страница `/l/<код>`, программа или Telegram.
 *
 * Привязка — ТОЛЬКО по нажатию: сам экран ничего не подтверждает, даже если гость пришёл по ссылке.
 * Знак сверки тот же, что на экране сайта: подменённый QR видно глазами.
 */
export function Page(): ReactElement {
  const [code] = useState(readSiteLink)
  if (code === null) return <Navigate to="/" replace />
  return <Ask code={code} />
}

function Ask({ code }: { code: string }): ReactElement {
  const t = useT()
  const peek = useSiteLinkPeek(code)
  const confirm = useConfirmSiteLink()
  const decline = useDeclineSiteLink()

  // Решение принято — код больше не поднимаем: «назад» и перезапуск не вернут сюда.
  const over = peek.data !== undefined && peek.data.status !== 'WAITING'
  // Сбой связи — не решение: код остаётся, «Повторить» и перезапуск вернут сюда же.
  const settled =
    confirm.isSuccess || decline.isSuccess || over || final(confirm.error) || final(peek.error)
  useEffect(() => {
    if (settled) clearSiteLink()
  }, [settled])

  if (confirm.data !== undefined) return <Done result={confirm.data} />
  if (decline.isSuccess) return <Declined />
  const failure = confirm.error ?? peek.error
  if (failure !== null) {
    if (failure instanceof ApiError && failure.code === 'ALREADY_LINKED')
      return <LinkOver kind="taken" inside />
    if (failure instanceof ApiError && (failure.status === 404 || failure.status === 410)) {
      return <LinkOver kind="gone" inside />
    }
    return (
      <Trouble onRetry={() => (confirm.error === null ? void peek.refetch() : confirm.reset())} />
    )
  }
  if (peek.data !== undefined && over) {
    return <LinkOver kind={peek.data.status === 'CONFIRMED' ? 'taken' : 'gone'} inside />
  }

  const busy = confirm.isPending || decline.isPending || peek.data === undefined
  return (
    <main className="gate link">
      <div className="link__body">
        <h1 className="link__title">{t('link.ask.title')}</h1>
        <p className="link__sub">{t('link.ask.sub')}</p>
        <LinkHead peek={peek.data} />
        <dl className="link__rows">
          <div>
            <dt>{t('link.ask.venues')}</dt>
            <dd>{peek.data?.venues.join(', ') ?? '…'}</dd>
          </div>
          <div>
            <dt>{t('link.ask.mark')}</dt>
            <dd className="link__mark" data-numeric="">
              {peek.data?.mark ?? '…'}
            </dd>
          </div>
        </dl>
        <p className="link__gets">{t('link.ask.gets')}</p>
        <div className="link__actions">
          <button
            className="signin__submit link__primary"
            type="button"
            disabled={busy}
            onClick={() => {
              confirm.mutate(code)
            }}
          >
            {confirm.isPending ? t('link.ask.pending') : t('link.ask.yes')}
          </button>
          <button
            className="gate__way link__wide"
            type="button"
            disabled={busy}
            onClick={() => {
              decline.mutate(code)
            }}
          >
            {t('link.ask.no')}
          </button>
        </div>
      </div>
      <footer className="gate__foot">
        <LanguageSwitch />
      </footer>
    </main>
  )
}

/**
 * Подключено. С компьютера — «вернитесь к компьютеру»: сайт уже видит карту. С этого же телефона — назад на
 * сайт заведения: вкладка сайта сама узнает о подтверждении, даже если браузер её выгрузил (корзина и
 * ожидание лежат у сайта в localStorage).
 */
function Done({ result }: { result: SiteLinkConfirmed }): ReactElement {
  const t = useT()
  const format = useFormat()
  const phone = result.device === 'phone' && result.returnUrl !== null
  const back = (): void => {
    if (result.returnUrl === null) return
    // Telegram — во внешний браузер, где осталась вкладка сайта; программа — тем же путём, что «Заказать»
    // (вкладка Chrome с его хранилищем: там корзина), а не переходом WebView самой программы; браузер — переходом.
    if (insideTelegram() && telegramOpenLink(result.returnUrl)) return
    if (isNativeApp()) {
      void openExternal(result.returnUrl)
      return
    }
    window.location.assign(result.returnUrl)
  }

  return (
    <main className="gate link">
      <div className="link__body link__body--center">
        <div className="link__badge link__badge--ok" aria-hidden="true">
          ✓
        </div>
        <h1 className="link__title">{t('link.done.title')}</h1>
        <p className="link__sub">{t(phone ? 'link.done.phone' : 'link.done.pc')}</p>
        <div className="link__card">
          <span className="link__cardTop">
            <span className="link__cardGlyph" aria-hidden="true">
              <BrandGlyph />
            </span>
            {result.venue.name}
          </span>
          <b data-numeric="">{format.points(result.points)}</b>
          <small>{t('link.done.earn')}</small>
        </div>
        <div className="link__actions">
          {phone ? (
            <button className="signin__submit link__primary" type="button" onClick={back}>
              {t('link.done.back')}
            </button>
          ) : null}
          {isNativeApp() || insideTelegram() || !phone ? (
            <Link className="gate__way link__wide" to="/" replace>
              {t('link.openCard')}
            </Link>
          ) : null}
        </div>
      </div>
      <footer className="gate__foot">
        <LanguageSwitch />
      </footer>
    </main>
  )
}

function Declined(): ReactElement {
  const t = useT()
  return (
    <main className="gate link">
      <div className="link__body link__body--center">
        <div className="link__badge link__badge--lock" aria-hidden="true">
          ✕
        </div>
        <h1 className="link__title">{t('link.declined.title')}</h1>
        <p className="link__sub">{t('link.declined.text')}</p>
        <Link className="gate__way link__wide" to="/" replace>
          {t('link.openCard')}
        </Link>
      </div>
    </main>
  )
}

/** Ответ сервера, после которого этот код уже не подключить. */
function final(error: Error | null): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.status === 409 || error.status === 410)
  )
}

function Trouble({ onRetry }: { onRetry: () => void }): ReactElement {
  const t = useT()
  return (
    <main className="gate link">
      <div className="link__body link__body--center">
        <h1 className="link__title">{t('link.trouble.title')}</h1>
        <p className="link__sub">{t('link.trouble.text')}</p>
        <button className="gate__way link__wide" type="button" onClick={onRetry}>
          {t('trouble.other.action')}
        </button>
      </div>
    </main>
  )
}
