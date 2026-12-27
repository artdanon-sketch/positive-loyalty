import type { VisitItem, VisitMarkResult } from '@positive/contracts'

import { ApiError } from '../../shared/api/http'

/**
 * Отметки, на которые сервер ещё не ответил. docs/02, раздел 3.13.
 *
 * ОТМЕТКА ЛОЖИТСЯ СЮДА ДО ОТПРАВКИ и уходит отсюда только с ответом сервера. Поэтому ни
 * обрыв, ни выход из гостя, ни закрытая программа её не теряют и не задваивают: ключ повтора
 * один на нажатие и переживает всё это. Как у чеков (`offline-queue.ts`), хранится намерение —
 * кому и что; счёт и подарок считает сервер.
 *
 * ОДНА НА ГОСТЯ. Пока судьба отметки неизвестна, вторую этому же гостю не ставим: нажатие
 * досылает первую. Иначе «не сработало, нажму ещё» стало бы вторым штампом.
 *
 * ПОД ЧУЖИМ ИМЕНЕМ САМА НЕ УХОДИТ: владелец видит, кто отметил, а сервер берёт имя из входа.
 */

export interface WaitingMark {
  /** Ключ повтора. Один на нажатие. */
  readonly key: string
  readonly tenantId: string
  readonly staffId: string
  readonly staffName: string
  readonly membershipId: string
  readonly guestName: string | null
  readonly serviceId: string
  readonly optionKey: string
  readonly item: Pick<VisitItem, 'name' | 'minutes' | 'label'>
  readonly at: number
  /** Отправляли — ответа нет. Без этого слова отметка ещё в пути, и пугать ею рано. */
  readonly unanswered?: true
  /** Сервер отказал, когда мастера на экране уже не было: разбирает человек. */
  readonly refused?: string
}

/** Дошло, пока мастер смотрел не сюда: без этих слов он не узнал бы о подарке. */
export interface ArrivedMark {
  readonly mark: WaitingMark
  readonly gift: VisitMarkResult['gift']
}

export interface VisitQueue {
  readonly waiting: readonly WaitingMark[]
  readonly arrived: readonly ArrivedMark[]
}

const STORE = 'positive.pos.visit-marks'

const isMark = (value: unknown): value is WaitingMark => {
  const mark = value as Partial<WaitingMark> | null
  return (
    typeof mark === 'object' &&
    typeof mark?.key === 'string' &&
    typeof mark.tenantId === 'string' &&
    typeof mark.staffId === 'string' &&
    typeof mark.membershipId === 'string' &&
    typeof mark.serviceId === 'string' &&
    typeof mark.optionKey === 'string' &&
    typeof mark.item?.name?.en === 'string'
  )
}

const stored = (): readonly WaitingMark[] => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isMark) : []
  } catch {
    return []
  }
}

/** Программу закрыли с отметкой в пути — ответа уже не будет. */
const load = (): readonly WaitingMark[] =>
  stored().map((mark) => ({ ...mark, unanswered: true as const }))

let state: VisitQueue | null = null
const listeners = new Set<() => void>()
const tell = (): void => {
  for (const listener of listeners) {
    listener()
  }
}

// Касса открыта в двух вкладках: список один, иначе вкладка стёрла бы отметку соседней.
window.addEventListener('storage', ({ key }) => {
  if (key === STORE && state !== null) {
    state = { ...state, waiting: stored() }
    tell()
  }
})
const flying = new Map<string, Promise<VisitMarkResult>>()

export const visitQueue = (): VisitQueue => (state ??= { waiting: load(), arrived: [] })

export const subscribeVisitQueue = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const change = (next: Partial<VisitQueue>): void => {
  state = { ...visitQueue(), ...next }
  try {
    window.localStorage.setItem(STORE, JSON.stringify(state.waiting))
  } catch {
    // Хранилище закрыто: до перезапуска программы отметка живёт в памяти.
  }
  tell()
}

export const dropMark = (key: string): void => {
  change({ waiting: visitQueue().waiting.filter((mark) => mark.key !== key) })
}

export const dismissArrived = (key: string): void => {
  change({ arrived: visitQueue().arrived.filter(({ mark }) => mark.key !== key) })
}

export const dismissArrivedOf = (membershipId: string): void => {
  const arrived = visitQueue().arrived.filter(({ mark }) => mark.membershipId !== membershipId)
  if (arrived.length < visitQueue().arrived.length) {
    change({ arrived })
  }
}

/** Один ответ могут ждать двое — кнопка и таймер; весть всё равно одна. */
export const announceArrived = (arrived: ArrivedMark): void => {
  const others = visitQueue().arrived.filter(({ mark }) => mark.key !== arrived.mark.key)
  change({ arrived: [...others, arrived] })
}

const patch = (key: string, add: Partial<WaitingMark>): void => {
  change({
    waiting: visitQueue().waiting.map((mark) => (mark.key === key ? { ...mark, ...add } : mark)),
  })
}

export const refuseMark = (key: string, refused: string): void => {
  patch(key, { refused })
}

/** Ответа уже ждёт тот, кто нажал: досылка по таймеру ему не нужна. */
export const isFlying = (key: string): boolean => flying.has(key)

/** Отметка этого гостя, судьба которой неизвестна. */
export const waitingFor = (
  { waiting }: VisitQueue,
  tenantId: string,
  membershipId: string,
): WaitingMark | undefined =>
  waiting.find(
    (mark) =>
      mark.tenantId === tenantId &&
      mark.membershipId === membershipId &&
      mark.refused === undefined,
  )

/**
 * Неизвестно, дошло ли. Обрыв — и ответы, которые даёт не касса, а дорога к ней: сервер
 * перезапускается, вход истёк, запросов слишком много.
 */
export const isUnsettled = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.status >= 500 || [401, 408, 429].includes(error.status)

/**
 * Отправить: сперва записать, потом слать. Та же отметка, уже летящая, второй раз не
 * отправляется — двойное нажатие и досылка по таймеру ждут один ответ.
 */
export const sendMark = (
  mark: WaitingMark,
  post: (mark: WaitingMark) => Promise<VisitMarkResult>,
): Promise<VisitMarkResult> => {
  const already = flying.get(mark.key)
  if (already !== undefined) {
    return already
  }
  if (!visitQueue().waiting.some(({ key }) => key === mark.key)) {
    change({ waiting: [...visitQueue().waiting, mark] })
  }
  const flight = post(mark)
    .then((result) => {
      dropMark(mark.key)
      return result
    })
    .catch((error: unknown) => {
      if (isUnsettled(error)) {
        patch(mark.key, { unanswered: true })
      }
      throw error
    })
    .finally(() => {
      flying.delete(mark.key)
    })
  flying.set(mark.key, flight)
  return flight
}

/** Тест запускает программу заново: память пуста, хранилище на месте. */
export const forgetWaitingForTests = (): void => {
  state = null
  flying.clear()
}
