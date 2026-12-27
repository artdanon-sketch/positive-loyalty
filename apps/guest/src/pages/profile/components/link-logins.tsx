import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactElement } from 'react'
import {
  GuestLinkLoginResult,
  TelegramLoginStartResult,
  type CardMergeOffer,
  type GuestLoginMethod,
  type TelegramLoginState,
} from '@positive/contracts'

import { ApiError } from '../../../shared/api/api-client'
import { useServerLogins } from '../../../shared/api/server-logins'
import { env } from '../../../shared/config/env'
import { isNativeApp } from '../../../shared/config/platform'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import type { TranslationKey } from '../../../shared/i18n/dictionaries'
import { googleWorksHere } from '../../../shared/native/google-available'
import { useSession } from '../../../shared/session/session-context'
import { hasPoints } from '../../../shared/venue/visits'
import { LOGINS_QUERY_KEY, useVenueList } from '../../card/hooks'
import { GoogleButton } from '../../signin/GoogleButton'
import { NativeGoogleButton } from '../../signin/NativeGoogleButton'
import { TelegramButton } from '../../signin/TelegramButton'

/**
 * «Подключить Telegram» и «Подключить Google» — чтобы приложение, Telegram и браузер
 * открывали одну карту. docs/02, раздел 1.3.2.
 *
 * Без этого вошедший через Google и открывший мини-приложение получал вторую карту с
 * отдельными баллами: почты Telegram не даёт, узнать в нём того же человека не по чему.
 */
export function LinkLogins({
  methods,
  telegramOnly = false,
}: {
  readonly methods: readonly GuestLoginMethod[]
  /** На листе «Открыть на другом телефоне»: там нужен именно Telegram. */
  readonly telegramOnly?: boolean
}): ReactElement | null {
  const t = useT()
  const { authPost } = useSession()
  const client = useQueryClient()
  const server = useServerLogins()
  const [refusal, setRefusal] = useState<string | null>(null)
  // Новый отказ — новая кнопка: иначе рядом с причиной висело бы «ссылка устарела».
  const [refusals, setRefusals] = useState(0)
  // Вторая карта с баллами: что получится и как повторить запрос с согласием. docs/02, 1.3.3.
  const [offer, setOffer] = useState<PendingMerge | null>(null)
  const [merged, setMerged] = useState(false)

  const telegram = server.data?.telegram === true && !methods.includes('TELEGRAM')
  const google =
    !telegramOnly &&
    server.data?.google === true &&
    googleWorksHere() &&
    !methods.includes('GOOGLE')

  const refuse = (message: string): void => {
    setRefusal(message)
    setRefusals((count) => count + 1)
  }

  const link = async (path: string, body: LinkBody): Promise<TelegramLoginState> => {
    try {
      // `merge: 'ask'` — у второго входа своя карта с баллами: не отказ, а предложение.
      const result = await authPost(path, { merge: 'ask', ...body }, GuestLinkLoginResult)
      if (result.merge !== undefined) {
        setOffer({ path, body, merge: result.merge })
        return 'PENDING'
      }
      if (result.state === 'READY') {
        await client.invalidateQueries({ queryKey: LOGINS_QUERY_KEY })
      }
      return result.state
    } catch (error) {
      // Отказ сервера повтором не лечится; обрыв связи пробросим — опрос бота повторит сам.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        refuse(t(refusalKey(error)))
        return 'EXPIRED'
      }
      throw error
    }
  }

  const onGoogle = (idToken: string): void => {
    setRefusal(null)
    link('/guest/logins/google', { idToken }).catch(() => {
      refuse(t('profile.link.failed'))
    })
  }

  if (offer !== null) {
    return (
      <MergeOffer
        offer={offer.merge}
        onCancel={() => {
          setOffer(null)
        }}
        error={refusal}
        onConfirm={async () => {
          setRefusal(null)
          let result: GuestLinkLoginResult
          try {
            result = await authPost(
              offer.path,
              { ...offer.body, merge: 'confirm' },
              GuestLinkLoginResult,
            )
          } catch (error) {
            if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
              setOffer(null)
              refuse(t(refusalKey(error)))
            } else {
              // Связь оборвалась: предложение остаётся, нажать можно ещё раз.
              setRefusal(t('profile.link.failed'))
            }
            return
          }
          setOffer(null)
          if (result.state === 'READY') {
            setMerged(true)
            // Баллы и заведения теперь другие — карта перечитывается целиком.
            await client.invalidateQueries()
          } else {
            // Подтверждение в боте живёт пять минут: прошло — подключать заново.
            refuse(t('signin.telegram.expired'))
          }
        }}
      />
    )
  }

  if (merged) {
    return (
      <p className="logins__hint" role="status">
        {t('profile.merge.done')}
      </p>
    )
  }

  if (!telegram && !google) {
    return null
  }

  return (
    <div className="logins__link">
      {telegramOnly ? null : <p className="logins__hint">{t('profile.link.hint')}</p>}
      {refusal === null ? null : (
        <p className="signin__error" role="alert">
          {refusal}
        </p>
      )}
      {telegram ? (
        <TelegramButton
          key={refusals}
          disabled={false}
          link={{
            label: t('profile.link.telegram'),
            start: () => {
              setRefusal(null)
              return authPost('/guest/logins/telegram/start', {}, TelegramLoginStartResult)
            },
            poll: (requestId, claimSecret) =>
              link('/guest/logins/telegram', { requestId, claimSecret }),
          }}
        />
      ) : null}
      {google && isNativeApp() ? (
        <NativeGoogleButton
          clientId={env.VITE_GOOGLE_CLIENT_ID ?? ''}
          disabled={false}
          onToken={onGoogle}
        />
      ) : null}
      {google && !isNativeApp() ? <GoogleButton disabled={false} onToken={onGoogle} /> : null}
    </div>
  )
}

type LinkBody = Readonly<Record<string, string>>

interface PendingMerge {
  readonly path: string
  readonly body: LinkBody
  readonly merge: CardMergeOffer
}

const MERGE_REFUSALS: Readonly<Record<string, TranslationKey>> = {
  FOREIGN_NETWORK: 'profile.merge.foreign',
  OPEN_OPERATION: 'profile.merge.busy',
  LOGIN_CLASH: 'profile.merge.clash',
  NEEDS_STAFF: 'profile.merge.staff',
}

const refusalKey = (error: ApiError): TranslationKey => {
  if (error.code === 'CARDS_CANNOT_MERGE') {
    return MERGE_REFUSALS[error.reason ?? ''] ?? 'profile.link.taken'
  }
  if (error.code === 'CURRENT_CARD_EMPTY') {
    return 'profile.link.switch'
  }
  return error.status === 409 ? 'profile.link.taken' : 'profile.link.failed'
}

/**
 * «Объединить две карты: 100 + 50 = 150?» по каждому заведению второй карты. Слияние
 * необратимо — поэтому сначала цифры и явная кнопка, а не молчаливое сложение.
 */
function MergeOffer({
  offer,
  error,
  onConfirm,
  onCancel,
}: {
  readonly offer: CardMergeOffer
  readonly error: string | null
  readonly onConfirm: () => Promise<void>
  readonly onCancel: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const [busy, setBusy] = useState(false)
  // Из списка, а не из кошелька: в заведении может состоять только вторая карта.
  const list = useVenueList()
  // Пока он едет, нули не пишем: у салона они были бы неправдой.
  const withPoints = ({ tenantId, total }: CardMergeOffer['venues'][number]): boolean => {
    const listed = list.data?.items.find((venue) => venue.tenantId === tenantId)
    return listed === undefined ? total > 0 || !list.isPending : hasPoints(listed)
  }

  return (
    <section className="merge" aria-labelledby="merge-title">
      <h3 className="merge__title" id="merge-title">
        {t('profile.merge.title')}
      </h3>
      <p className="logins__hint">{t('profile.merge.lead')}</p>
      {error === null ? null : (
        <p className="signin__error" role="alert">
          {error}
        </p>
      )}
      <ul className="merge__venues">
        {offer.venues.map((venue) => (
          <li className="merge__venue" key={venue.tenantId}>
            <span className="merge__name">{venue.venue}</span>
            {withPoints(venue) ? (
              <span className="merge__sum">
                {format.pointsNumber(venue.mine)} + {format.pointsNumber(venue.theirs)} ={' '}
                <b>{format.pointsNumber(venue.total)}</b> {format.pointsUnit(venue.total)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="merge__actions">
        <button
          className="birthday__primary"
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void onConfirm().finally(() => {
              setBusy(false)
            })
          }}
        >
          {t('profile.merge.confirm')}
        </button>
        <button className="birthday__link" type="button" disabled={busy} onClick={onCancel}>
          {t('profile.merge.cancel')}
        </button>
      </div>
    </section>
  )
}
