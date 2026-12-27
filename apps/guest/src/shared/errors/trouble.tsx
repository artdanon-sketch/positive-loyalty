import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { visitsCount } from '../venue/visits'
import { useFormat, useT } from '../i18n/i18n-context'
import { useSession } from '../session/session-context'
import { useAppUpdate } from '../update/use-app-update'
import { failureOf, failureRef, reportFailure, type Failure } from './failure'
import { readLastCard } from './last-card'
import offline from './posik-offline.svg?inline'
import other from './posik-other.svg?inline'
import server from './posik-server.svg?inline'
import session from './posik-session.svg?inline'
import update from './posik-update.svg?inline'

type Trouble = Exclude<Failure, 'stale'> | 'update'

const PICTURE: Readonly<Record<Trouble, string>> = { offline, server, session, update, other }

/** Пауза перед каждой следующей попыткой; дальше — по последней. */
const RETRY_S = [3, 5, 10, 20, 30] as const

const RELOADED = 'positive.guest.reloadedFor'

/** Страницу уже перезагружали по этой же ошибке — новой версии там нет. */
const reloadedFor = (ref: string | null): boolean => {
  try {
    return ref !== null && window.sessionStorage.getItem(RELOADED) === ref
  } catch {
    return true
  }
}

/**
 * Экран «что-то случилось». Владелец 16.12.2026: «лучше чтобы показывалась чтото прикольное и
 * было описание и пояснение что сделать». Картинка — ПОСик, герой роликов POSitive
 * (рисует `D:/claude-work/loyalty-error-1612/draw.cjs`); вшита в код: без связи её неоткуда
 * взять.
 *
 * ОДНА ФРАЗА — ЧТО СЛУЧИЛОСЬ, ОДНА — ЧТО СДЕЛАТЬ, ОДНА КНОПКА. Технического текста нет никогда:
 * он уходит в журнал, а гостю — короткий номер (failure.ts).
 *
 * ОТВЕТ НЕ РАЗОБРАЛСЯ — ПОЧТИ ВСЕГДА СТАРАЯ СБОРКА: «попробовать снова» не поможет, поэтому
 * предлагаем обновить. В браузере и Telegram обновление — это перезагрузка страницы, но один
 * раз: не помогло — значит, дело не в версии.
 *
 * НЕТ СВЯЗИ И СЕРВЕР ОТДЫХАЕТ — ПРОБУЕМ САМИ, реже и реже; вернулась сеть — сразу.
 */
export function Trouble({
  error,
  onRetry,
  crash = false,
}: {
  error: unknown
  onRetry: () => void
  /** Упал сам экран, а не запрос. */
  crash?: boolean
}): ReactElement {
  const t = useT()
  const { signOut } = useSession()
  const app = useAppUpdate()
  const failure = failureOf(error)
  const ref = failureRef(error)
  const [reloaded] = useState(() => reloadedFor(ref))
  const trouble = troubleOf(failure, app.update !== null, app.installed === null && !reloaded)
  const waits = trouble === 'offline' || trouble === 'server'

  useAutoRetry(waits, onRetry)
  useEffect(() => {
    reportFailure(error, crash)
  }, [error, crash])

  return (
    <section className={`trouble trouble--${trouble}`} role="alert">
      <img className="trouble__picture" src={PICTURE[trouble]} alt="" width={260} height={235} />
      <h2 className="trouble__title">{t(`trouble.${trouble}.title`)}</h2>
      <p className="trouble__text">
        {t(
          trouble === 'update' && app.progress === 'failed'
            ? 'update.failed'
            : `trouble.${trouble}.text`,
        )}
      </p>
      {trouble === 'offline' ? <LastCard /> : null}
      {trouble === 'update' && app.update?.kind === 'apk' ? (
        <a className="trouble__action" href={app.update.apkUrl}>
          {t('update.download')}
        </a>
      ) : (
        <button
          className="trouble__action"
          disabled={app.progress === 'loading'}
          type="button"
          onClick={() => {
            if (trouble === 'session') {
              signOut()
            } else if (trouble !== 'update') {
              onRetry()
            } else if (app.update === null) {
              reloadFor(ref)
            } else {
              app.install()
            }
          }}
        >
          {t(app.progress === 'loading' ? 'update.loading' : `trouble.${trouble}.action`)}
        </button>
      )}
      {waits ? (
        <p className="trouble__wait">
          <span className="trouble__dots" aria-hidden="true" />
          {t('trouble.auto')}
        </p>
      ) : null}
      {ref === null ? null : (
        <small className="trouble__ref">{t('trouble.ref').replace('{ref}', ref)}</small>
      )}
    </section>
  )
}

function troubleOf(failure: Failure, hasUpdate: boolean, canReload: boolean): Trouble {
  if (failure === 'stale') {
    return hasUpdate || canReload ? 'update' : 'other'
  }

  return failure === 'other' && hasUpdate ? 'update' : failure
}

function reloadFor(ref: string | null): void {
  try {
    window.sessionStorage.setItem(RELOADED, ref ?? '')
  } catch {
    // Не запомнили — в худшем случае предложим обновить ещё раз.
  }
  window.location.reload()
}

function useAutoRetry(active: boolean, onRetry: () => void): void {
  const retry = useRef(onRetry)
  useEffect(() => {
    retry.current = onRetry
  })

  useEffect(() => {
    if (!active) {
      return
    }
    let attempt = 0
    let timer = 0
    const next = (): void => {
      const pause = RETRY_S[Math.min(attempt, RETRY_S.length - 1)] ?? 30
      timer = window.setTimeout(
        () => {
          attempt += 1
          retry.current()
          next()
          // Разброс — чтобы телефоны всего зала не били по серверу в одну секунду.
        },
        pause * (800 + Math.random() * 400),
      )
    }
    const now = (): void => {
      retry.current()
    }
    next()
    window.addEventListener('online', now)

    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', now)
    }
  }, [active])
}

/** Баланс с прошлого раза и код, если он ещё живой. */
function LastCard(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const [card] = useState(() => readLastCard())

  if (card === null || (card.venues.length === 0 && card.code === null)) {
    return null
  }

  return (
    <div className="last-card">
      {card.code === null ? null : (
        <p className="last-card__code">
          <span>{t('card.qr.code')}</span>
          <b data-numeric="">{`${card.code.value.slice(0, 3)} ${card.code.value.slice(3)}`}</b>
        </p>
      )}
      <ul className="last-card__list">
        {card.venues.slice(0, 4).map((venue) => (
          <li key={venue.name}>
            <span>{venue.name}</span>
            <b data-numeric="">
              {venue.visits === undefined
                ? format.points(venue.points)
                : visitsCount(venue.visits, t)}
            </b>
          </li>
        ))}
      </ul>
      <small>
        {t('trouble.offline.saved').replace(
          '{date}',
          format.dateTime(new Date(card.at).toISOString()),
        )}
      </small>
    </div>
  )
}
