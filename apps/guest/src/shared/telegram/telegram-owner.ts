import { insideTelegram, telegramUserId } from './mini-app'

/** Чей вход помним: у двух аккаунтов Telegram на одном телефоне память страницы общая. */
const USER_KEY = 'positive.guest.telegramUser'

export const rememberedUser = (): string | null => {
  try {
    return window.localStorage.getItem(USER_KEY)
  } catch {
    return null
  }
}

export const rememberUser = (id: string | null): void => {
  try {
    if (id !== null) {
      window.localStorage.setItem(USER_KEY, id)
    }
  } catch {
    // Нет памяти — в следующий раз просто войдём заново.
  }
}

/**
 * Сохранённый вход — другого аккаунта Telegram. Продолжать его нельзя: гость увидел бы и
 * потратил чужие баллы. Сюда же — вход, о хозяине которого ничего не записано.
 */
export const storedLoginIsForeign = (): boolean => {
  const user = insideTelegram() ? telegramUserId() : null

  return user !== null && user !== rememberedUser()
}
