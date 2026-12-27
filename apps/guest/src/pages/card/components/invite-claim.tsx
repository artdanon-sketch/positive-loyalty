import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { ApiError } from '../../../shared/api/api-client'
import type { TranslationKey } from '../../../shared/i18n/dictionaries'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { welcomeText } from '../../../shared/invite/invite-texts'
import { clearInvite, readInvite } from '../../../shared/invite/pending-invite'
import { useClaimInvite, useInvitePreview } from '../hooks'

/**
 * Ссылка в заведение, открытая до входа: приглашение друга или табличка на столе.
 * docs/02, разделы 2.5 и 2.6 · docs/11, У6 и У7.
 *
 * Принимается один раз, как только открылась карта: запомненное стирается сразу,
 * чтобы отказ («своя ссылка») не всплывал при каждом открытии. Ответ — одной
 * строкой над картой; по коду ошибки, а не по тексту сервера, потому что гостю
 * нужен совет, что делать, а не причина отказа.
 */

const ERRORS: Partial<Record<string, TranslationKey>> = {
  SELF_REFERRAL: 'invite.claim.self',
  INVITE_NOT_FOUND: 'invite.claim.notFound',
  CHANNEL_NOT_FOUND: 'invite.claim.linkNotFound',
  CLAIM_NOT_FOUND: 'invite.claim.partnerNotFound',
  ALREADY_PARTNER: 'invite.claim.alreadyPartner',
}

export function InviteClaim({
  onPartner,
}: {
  /** Гость стал блогером: карта открывается на этом заведении — «Я партнёр» там. */
  onPartner: (tenantId: string) => void
}): ReactElement | null {
  const t = useT()
  const [invite] = useState(readInvite)
  const [dismissed, setDismissed] = useState(false)
  // Strict Mode монтирует эффекты дважды; второй запрос ответил бы «уже гость»
  // и спрятал бы настоящий результат первого.
  const started = useRef(false)
  const { mutate, data, error, isPending, isIdle } = useClaimInvite()
  const format = useFormat()
  // Что получит сам друг — тем же ответом, что на экране входа (круг 3, В1).
  const preview = useInvitePreview(invite)

  useEffect(() => {
    if (invite === null || started.current) {
      return
    }

    started.current = true
    clearInvite()
    mutate(invite, {
      onSuccess: (claimed) => {
        if (claimed.promoCode !== undefined) {
          onPartner(claimed.tenantId)
        }
      },
    })
  }, [invite, mutate, onPartner])

  if (invite === null || dismissed || isIdle) {
    return null
  }

  // Друг ждёт баллов за первую покупку, табличке ждать нечего — и слова разные.
  // И баллов — тоже, если в заведении их нет.
  const noPoints = preview.data?.welcome === null && preview.data.earnRate === 0
  const joinedKey: TranslationKey =
    invite.kind !== 'channel'
      ? 'invite.claim.joined'
      : noPoints
        ? 'invite.claim.joinedVisits'
        : 'invite.claim.joinedChannel'

  const failed = error !== null
  const text = isPending
    ? t('invite.claim.pending')
    : failed
      ? t((error instanceof ApiError ? ERRORS[error.code] : undefined) ?? 'invite.claim.failed')
      : data === undefined
        ? null
        : data.promoCode !== undefined
          ? t('invite.claim.partner')
              .replace('{venue}', data.brandName)
              .replace('{code}', data.promoCode)
          : t(data.joined ? joinedKey : 'invite.claim.already').replace('{venue}', data.brandName)
  const welcome =
    data?.joined === true && invite.kind === 'referral' && preview.isSuccess
      ? welcomeText(preview.data, t, format.points)
      : null

  return (
    <section
      className={failed ? 'invite-claim invite-claim--error' : 'invite-claim'}
      role={failed ? 'alert' : 'status'}
      aria-label={t('invite.claim.label')}
    >
      <div className="invite-claim__body">
        <p className="invite-claim__text">{text}</p>
        {welcome === null ? null : <p className="invite-claim__text">{welcome}</p>}
      </div>
      {isPending ? null : (
        <button
          className="invite-claim__dismiss"
          type="button"
          onClick={() => {
            setDismissed(true)
          }}
        >
          {t('invite.claim.dismiss')}
        </button>
      )}
    </section>
  )
}
