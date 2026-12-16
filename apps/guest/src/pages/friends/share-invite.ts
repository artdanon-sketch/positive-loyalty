import { inviteLink } from '../../shared/invite/invite-link'
import { insideTelegram, telegramShare } from '../../shared/telegram/mini-app'

/**
 * Отправить приглашение: в Telegram — его выбором чата, иначе системным окном телефона —
 * туда, где друзья гостя. Нет окна — ссылка копируется.
 */
export async function shareInvite({
  tenantId,
  brandName,
  code,
  text,
}: {
  tenantId: string
  brandName: string
  code: string
  text: string
}): Promise<'shared' | 'copied' | 'failed'> {
  const url = inviteLink(tenantId, code)

  if (insideTelegram() && telegramShare(url, text)) {
    return 'shared'
  }

  // Переменной: иначе TypeScript считает, что без share браузера не бывает.
  const systemShare = 'share' in navigator

  if (systemShare) {
    try {
      await navigator.share({ title: brandName, text, url })
    } catch {
      // Гость закрыл окно — это не ошибка.
    }
    return 'shared'
  }

  try {
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch {
    return 'failed'
  }
}
