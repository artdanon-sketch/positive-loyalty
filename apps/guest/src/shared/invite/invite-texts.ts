import type { InvitePreview } from '@positive/contracts'

import type { TranslationKey } from '../i18n/dictionaries'

type T = (key: TranslationKey) => string

/** «Somchai K. зовёт вас в «Kata»» или, без имени, «Вас пригласили в «Kata»». */
export const inviteTitle = (preview: InvitePreview, t: T): string =>
  preview.inviterName === null
    ? t('invite.preview.venue').replace('{venue}', preview.brandName)
    : t('invite.preview.from')
        .replace('{name}', preview.inviterName)
        .replace('{venue}', preview.brandName)

/**
 * Что получит сам новый гость. Приветственные «при вступлении» сервер дарит,
 * когда касса находит гостя (`pos.service`, момент JOIN), — поэтому «при первом
 * визите», а не «уже начислено».
 */
export const welcomeText = (
  preview: InvitePreview,
  t: T,
  points: (minor: number) => string,
): string =>
  preview.welcome === null
    ? t('invite.welcome.none')
    : t(
        preview.welcome.trigger === 'ON_JOIN' ? 'invite.welcome.visit' : 'invite.welcome.purchase',
      ).replace('{amount}', points(preview.welcome.amount))
