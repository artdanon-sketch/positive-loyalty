import { insideTelegram, telegramShare } from '../../shared/telegram/mini-app'

/**
 * Отправить приглашение: в Telegram — его выбором чата, иначе системным окном телефона —
 * туда, где друзья гостя. Нет окна или оно не открылось — ссылка копируется. `failed` —
 * не вышло ничего: ссылку надо показать, чтобы её скопировали руками.
 */
export async function shareInvite({
  url,
  title,
  text,
}: {
  url: string
  title: string
  text: string
}): Promise<'shared' | 'copied' | 'failed'> {
  if (insideTelegram() && telegramShare(url, text)) {
    return 'shared'
  }

  // Переменной: иначе TypeScript считает, что без share браузера не бывает.
  const systemShare = 'share' in navigator

  if (systemShare) {
    try {
      await navigator.share({ title, text, url })
      return 'shared'
    } catch (error) {
      // Гость закрыл окно — это не ошибка.
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'shared'
      }
    }
  }

  try {
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch {
    return 'failed'
  }
}
