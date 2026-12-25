/**
 * Когда новую сборку можно поставить самим, без вопроса (владелец 26.12.2026).
 *
 * ПРАВИЛО — «ТОЧНО НЕ РАБОТАЮТ», А НЕ «ВРОДЕ НЕ РАБОТАЮТ»: новая сборка открывает
 * страницу заново, и всё незаконченное пропало бы. Поэтому экран сам помечает себя
 * `data-quiet-update`, и помечены только три: обзор, поиск гостя на кассе и вход.
 * Нет метки — не трогаем. Посреди чека, поиска, формы или при неотправленных чеках
 * остаётся плашка «Обновить».
 */

/** При запуске — пока человек ещё не коснулся экрана. */
const START_MS = 20_000
/** Потом — только если к программе не прикасались десять минут. */
const IDLE_MS = 10 * 60_000

export interface Moment {
  /** Экран, на котором нечего потерять. */
  readonly isQuietScreen: boolean
  /** Открыто окно, меню или в поле что-то набрано. */
  readonly isBusyScreen: boolean
  /** Идут запросы, или чеки ждут отправки. */
  readonly isBusyData: boolean
  readonly startedAt: number
  /** Последнее касание или клавиша; null — ещё не было. */
  readonly touchedAt: number | null
  readonly now: number
}

export const canUpdateQuietly = (moment: Moment): boolean => {
  if (!moment.isQuietScreen || moment.isBusyScreen || moment.isBusyData) {
    return false
  }

  const isStart = moment.touchedAt === null && moment.now - moment.startedAt <= START_MS

  return isStart || moment.now - (moment.touchedAt ?? moment.startedAt) >= IDLE_MS
}

/** Сборка, которая не ставится, не должна закрывать экран при каждом запуске. */
const MAX_TRIES = 3
const TRIES_KEY = 'positive.update.tries'

interface Tries {
  readonly build: number
  readonly count: number
}

const readTries = (build: number): number => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(TRIES_KEY) ?? 'null') as Tries | null
    return stored?.build === build ? stored.count : 0
  } catch {
    return 0
  }
}

/** Отметить попытку. `false` — попытки кончились или их нечем считать: останется плашка. */
export const takeTry = (build: number): boolean => {
  const count = readTries(build)

  if (count >= MAX_TRIES) {
    return false
  }

  try {
    window.localStorage.setItem(TRIES_KEY, JSON.stringify({ build, count: count + 1 }))
    return true
  } catch {
    return false
  }
}

/** Что сейчас на экране. */
export const screenState = (): Pick<Moment, 'isQuietScreen' | 'isBusyScreen'> => {
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input:not([type="checkbox"], [type="radio"]), textarea',
  )

  return {
    isQuietScreen: document.querySelector('[data-quiet-update]') !== null,
    isBusyScreen:
      document.querySelector('[role="dialog"], .app-more') !== null ||
      Array.from(fields).some((field) => field.value !== ''),
  }
}
