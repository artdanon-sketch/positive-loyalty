import { useState } from 'react'
import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'

import { formatBaht } from '../../../shared/format/baht'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { inviteLink } from '../../../shared/invite/invite-link'
import { insideTelegram, telegramShare } from '../../../shared/telegram/mini-app'
import { useReferral, useReferralEarnings } from '../hooks'
import { QrCode } from './qr-code'
import { ReferralEarnings } from './referral-earnings'

/**
 * «Пригласить друга» у заведения в кошельке. docs/02, раздел 2.5 · docs/11, У6.
 *
 * КНОПКА — ТОЛЬКО ТАМ, ГДЕ ПРИГЛАШЕНИЕ ЧТО-ТО ПРИНЕСЁТ: заведение включило награду,
 * и гость не в группе сравнения. Это решает сервер (`inviteReward`), а не экран.
 *
 * ПОДЕЛИТЬСЯ — СИСТЕМНЫМ ОКНОМ ТЕЛЕФОНА, где оно есть: гость отправит ссылку
 * в тот мессенджер, где его друзья. Нет окна — ссылка копируется.
 *
 * QR ТОЙ ЖЕ ССЫЛКИ — другу за соседним столом (владелец 07.12.2026: «какой кюар
 * или промокод он может создать»). Ниже — «Заработано на друзьях» и список друзей;
 * награда баллами или деньгами — как выбрало заведение этому гостю.
 */

/** Подписи процента по кругам: друг, его друзья, третий круг. */
const LEVEL_KEYS = ['invite.level.1', 'invite.level.2', 'invite.level.3'] as const

/**
 * Раскрытое приглашение: ссылка, код, условия и счётчики. Открывается плиткой
 * «Заработано на друзьях» под картой заведения (вид A+C); закрывается «Скрыть».
 */
export function VenueInvite({
  membership,
  onClose,
}: {
  membership: WalletMembership
  onClose: () => void
}): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const [copied, setCopied] = useState(false)
  const referral = useReferral(membership.tenantId, true)
  const earnings = useReferralEarnings(membership.tenantId, true)
  const cash = earnings.data?.mode === 'CASH'

  if (membership.inviteReward === null) {
    return null
  }

  const ready =
    referral.isSuccess && referral.data.enabled && referral.data.code !== null
      ? { ...referral.data, code: referral.data.code }
      : null
  const link = ready === null ? null : inviteLink(membership.tenantId, ready.code)
  const inTelegram = insideTelegram()
  const systemShare = 'share' in navigator
  const canShare = inTelegram || systemShare

  const share = async (): Promise<void> => {
    if (link === null) {
      return
    }

    const text = t('invite.shareText').replace('{venue}', membership.brandName)

    if (inTelegram && telegramShare(link, text)) {
      return
    }

    if (systemShare) {
      try {
        await navigator.share({
          title: membership.brandName,
          text,
          url: link,
        })
      } catch {
        // Гость закрыл окно — это не ошибка.
      }
      return
    }

    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const inputId = `invite-link-${membership.tenantId}`

  return (
    <div className="venue__invite" id={`invite-${membership.tenantId}`}>
      {referral.isPending ? (
        <p className="venue__inviteHint" role="status">
          {t('invite.loading')}
        </p>
      ) : referral.isError ? (
        <p className="venue__inviteHint venue__inviteHint--error" role="alert">
          {t('invite.error')}{' '}
          <button
            className="venue__inviteLink"
            type="button"
            onClick={() => {
              void referral.refetch()
            }}
          >
            {t('invite.retry')}
          </button>
        </p>
      ) : ready === null || link === null ? (
        <p className="venue__inviteHint">{t('invite.off')}</p>
      ) : (
        <>
          {ready.reward > 0 ? (
            <p className="venue__inviteHint">
              {t(cash ? 'invite.rewardCash' : 'invite.reward').replace(
                '{amount}',
                cash ? formatBaht(ready.reward) : format.points(ready.reward),
              )}
            </p>
          ) : null}
          {/* Процент с покупок друзей — по кругам; нулевой круг не упоминаем. */}
          {ready.levels.map((pct, index) =>
            pct > 0 ? (
              <p className="venue__inviteHint" key={LEVEL_KEYS[index] ?? index}>
                {t(
                  cash && index === 0
                    ? 'invite.level.1cash'
                    : (LEVEL_KEYS[index] ?? 'invite.level.1'),
                ).replace('{pct}', format.percent(pct))}
              </p>
            ) : null,
          )}
          <div className="venue__inviteQr">
            <QrCode value={link} label={t('invite.qrLabel')} size={180} />
            <p className="venue__inviteHint">{t('invite.qrHint')}</p>
          </div>
          <label className="venue__inviteLabel" htmlFor={inputId}>
            {t('invite.link')}
          </label>
          <input
            id={inputId}
            className="venue__inviteUrl"
            type="text"
            readOnly
            value={link}
            onFocus={(event) => {
              event.target.select()
            }}
          />
          <p className="venue__inviteCode">{t('invite.code').replace('{code}', ready.code)}</p>
          <div className="venue__inviteActions">
            <button
              className="venue__inviteShare"
              type="button"
              onClick={() => {
                void share()
              }}
            >
              {canShare ? t('invite.share') : t('invite.copy')}
            </button>
            {copied ? (
              <span className="venue__inviteHint" role="status">
                {t('invite.copied')}
              </span>
            ) : null}
          </div>
          <p className="venue__inviteHint">
            {ready.reward > 0
              ? t('invite.stats')
                  .replace('{invited}', String(ready.invited))
                  .replace('{rewarded}', String(ready.rewarded))
                  .replace('{limit}', String(ready.limit))
              : t('invite.statsInvited').replace('{invited}', String(ready.invited))}
          </p>
          {/* Деньгами и баллами вместе, с друзьями; не пришло — итог баллов из журнала. */}
          {earnings.isSuccess ? (
            <ReferralEarnings data={earnings.data} />
          ) : ready.earned === undefined ? null : (
            <p className="venue__inviteHint venue__inviteEarned">
              {t('invite.earned').replace('{amount}', format.points(ready.earned))}
            </p>
          )}
        </>
      )}
      <button className="venue__inviteLink" type="button" onClick={onClose}>
        {t('invite.close')}
      </button>
    </div>
  )
}
