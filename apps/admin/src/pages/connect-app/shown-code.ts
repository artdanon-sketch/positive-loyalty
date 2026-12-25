import { OwnerCodeCreated } from '@positive/contracts'

/**
 * Показанный код — на случай, если браузер выгрузил вкладку, пока человек был в приложении.
 *
 * Только эта вкладка (sessionStorage) и только до конца подключения. Прав код не добавляет:
 * живёт две минуты, а подтвердить телефон может лишь сессия владельца, и её проверит сервер.
 */
const KEY = 'positive.owner-code'

export const readCode = (): OwnerCodeCreated | undefined => {
  try {
    return OwnerCodeCreated.safeParse(JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')).data
  } catch {
    return undefined
  }
}

export const rememberCode = (created: OwnerCodeCreated): void => {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(created))
  } catch {
    // Хранилище закрыто — код просто не переживёт перезагрузку страницы.
  }
}

export const forgetCode = (): void => {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // Нечего забывать.
  }
}
