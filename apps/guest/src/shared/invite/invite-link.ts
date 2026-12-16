import { publicCardUrl } from '../config/public-url'

/** Ссылка-приглашение для друга. Разбирает её `pending-invite.ts`. docs/02, раздел 2.5. */
export const inviteLink = (tenantId: string, code: string): string =>
  `${publicCardUrl()}/?venue=${encodeURIComponent(tenantId)}&ref=${encodeURIComponent(code)}`
