import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'

import { useT } from '../../../shared/i18n/i18n-context'
import { inviteLink, telegramLink } from '../../../shared/invite/invite-link'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useSheet } from '../../../shared/sheet/use-sheet'
import { PhoneQr } from '../../../shared/sheet/phone-qr'
import { useTelegramBot } from '../../../shared/telegram/use-telegram-bot'
import { QrIcon } from '../../../shared/icons'
import { useReferral } from '../../card/hooks'

/**
 * «Показать QR» — то же приглашение, что у «Поделиться», но для друга рядом: ему не нужно
 * ничего присылать. Бонусы те же: в ссылке код приглашения этого заведения.
 */
export function VenueQr({ membership }: { membership: WalletMembership }): ReactElement {
  const t = useT()
  const { open, show, close, trigger } = useSheet(`friend-qr:${membership.tenantId}`)

  return (
    <>
      <button
        ref={trigger}
        className="invite-card__qr"
        type="button"
        aria-haspopup="dialog"
        onClick={show}
      >
        <QrIcon />
        <span className="visually-hidden">{t('friends.qr')}</span>
      </button>
      {open ? <InviteQr membership={membership} onClose={close} /> : null}
    </>
  )
}

function InviteQr({
  membership,
  onClose,
}: {
  membership: WalletMembership
  onClose: () => void
}): ReactElement {
  const t = useT()
  const bot = useTelegramBot()
  const { tenantId, brandName } = membership
  // Код приглашения заводится этим запросом — поэтому по нажатию, а не при открытии вкладки.
  const referral = useReferral(tenantId, true)
  const code = referral.data?.enabled === true ? referral.data.code : null

  return (
    <BottomSheet
      title={t('friends.qrTitle').replace('{venue}', brandName)}
      sub={t('phoneQr.sub')}
      onClose={onClose}
    >
      {code !== null && bot !== undefined ? (
        <PhoneQr
          telegramUrl={
            bot === null ? null : telegramLink(bot, { kind: 'referral', tenantId, code })
          }
          browserUrl={inviteLink(tenantId, code)}
          browserHint={t('phoneQr.inviteBrowserHint')}
        />
      ) : (
        <div className="sheet__qr">
          <p className={`sheet__hint${referral.isError ? ' sheet__hint--error' : ''}`}>
            {t(
              referral.isError
                ? 'invite.error'
                : referral.isSuccess && code === null
                  ? 'invite.off'
                  : 'invite.loading',
            )}
          </p>
        </div>
      )}
    </BottomSheet>
  )
}
