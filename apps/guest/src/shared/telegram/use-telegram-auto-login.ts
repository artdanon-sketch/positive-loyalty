import { useEffect, useRef, useState } from 'react'

import { useSession } from '../session/session-context'
import { insideTelegram, telegramInitData, telegramReady, telegramUserId } from './mini-app'

/**
 * Вход без единого нажатия, когда карта открыта внутри Telegram.
 * docs/02, раздел 1.4.
 *
 * ЗАЧЕМ. Гость у стойки открывает карту ради кода кассиру. Экран входа в этот
 * момент — это потерянная секунда и иногда потерянный гость. Telegram уже знает,
 * кто он, и подписал это ключом бота: спрашивать нечего.
 *
 * НАЧАЛЬНОЕ СОСТОЯНИЕ СЧИТАЕТСЯ ДО ПЕРВОГО РИСОВАНИЯ, а не выставляется из
 * эффекта. Внутри Telegram с подписью в окне вход начнётся наверняка — значит
 * первым кадром должна быть заставка, а не мелькнувший экран входа.
 *
 * ПРОБУЕМ РОВНО ОДИН РАЗ. Подпись у мини-приложения одна на открытие окна:
 * если сервер её не принял (истекла, часы разошлись, бот сменил токен), второй
 * такой же запрос ответит то же самое. Повтор здесь превратился бы в цикл.
 *
 * ОТКАЗ НЕ ЛОМАЕТ ЭКРАН. Не вышло — показываем вход как всем: кнопки Telegram
 * и Google на месте, карта открывается вторым нажатием, а не первым.
 */

/** Чей вход помним: у двух аккаунтов Telegram на одном телефоне память страницы общая. */
const USER_KEY = 'positive.guest.telegramUser'

const rememberedUser = (): string | null => {
  try {
    return window.localStorage.getItem(USER_KEY)
  } catch {
    return null
  }
}

const rememberUser = (id: string | null): void => {
  try {
    if (id !== null) {
      window.localStorage.setItem(USER_KEY, id)
    }
  } catch {
    // Нет памяти — в следующий раз просто войдём заново.
  }
}

export type TelegramAutoLogin = 'idle' | 'trying' | 'failed'

const willTry = (): boolean => insideTelegram() && telegramInitData() !== null

export function useTelegramAutoLogin(): TelegramAutoLogin {
  const { status, session, signInWithTelegramMiniApp } = useSession()
  const [state, setState] = useState<TelegramAutoLogin>(() => (willTry() ? 'trying' : 'idle'))
  const tried = useRef(false)

  useEffect(() => {
    if (!insideTelegram()) {
      return
    }

    // Заставку Telegram снимаем сразу: она висит поверх страницы, пока ей
    // не сказали, что мы готовы, — даже если входить не придётся.
    telegramReady()
  }, [])

  useEffect(() => {
    // Сессия восстанавливается из памяти — ждём: гость, заходивший вчера,
    // не должен логиниться заново.
    if (status === 'restoring' || tried.current) {
      return
    }

    const initData = telegramInitData()

    if (initData === null) {
      return
    }

    tried.current = true

    // Вошёл тот же, кто открыл, — входить не нужно. Другой (второй аккаунт Telegram, чужая
    // память) — входим по подписи: иначе он увидел бы и потратил чужие баллы. Отметка
    // «пробовали» нужна и здесь: без неё «Выйти» тут же входило бы обратно.
    const user = telegramUserId()
    const same = session !== null && user !== null && user === rememberedUser()
    const ready = same
      ? Promise.resolve()
      : signInWithTelegramMiniApp(initData).then(() => {
          rememberUser(user)
        })

    ready
      .then(() => {
        setState('idle')
      })
      .catch(() => {
        setState('failed')
      })
  }, [status, session, signInWithTelegramMiniApp])

  return state
}
