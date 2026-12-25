import { afterEach, describe, expect, it } from 'vitest'

import { canUpdateQuietly, screenState, takeTry } from './quiet'

const MINUTE = 60_000

/** Запустили, показан пустой обзор, никто не трогал. */
const moment = {
  isQuietScreen: true,
  isBusyScreen: false,
  isBusyData: false,
  startedAt: 0,
  touchedAt: null,
  now: 5_000,
}

describe('Когда новую сборку можно поставить самим', () => {
  it('при запуске, пока экрана не коснулись', () => {
    expect(canUpdateQuietly(moment)).toBe(true)
    expect(canUpdateQuietly({ ...moment, touchedAt: 3_000 })).toBe(false)
    // Запустили и смотрят в цифры: момент запуска прошёл.
    expect(canUpdateQuietly({ ...moment, now: MINUTE })).toBe(false)
  })

  it('после десяти минут без касаний', () => {
    const later = { ...moment, touchedAt: MINUTE }
    expect(canUpdateQuietly({ ...later, now: 10 * MINUTE })).toBe(false)
    expect(canUpdateQuietly({ ...later, now: 11 * MINUTE })).toBe(true)
    expect(canUpdateQuietly({ ...moment, now: 10 * MINUTE })).toBe(true)
  })

  it.each([
    ['посреди чека или на экране без метки', { isQuietScreen: false }],
    ['открыто окно или что-то набрано', { isBusyScreen: true }],
    ['идёт запрос или чек ждёт отправки', { isBusyData: true }],
  ])('никогда: %s', (_name, state) => {
    expect(canUpdateQuietly({ ...moment, ...state })).toBe(false)
    expect(canUpdateQuietly({ ...moment, ...state, now: 600 * MINUTE })).toBe(false)
  })
})

describe('Что на экране', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    window.localStorage.clear()
  })

  it('метка есть, поля пустые — спокойно; набрали телефон или открыли лист — занято', () => {
    document.body.innerHTML = '<div data-quiet-update=""><input type="tel" /></div>'
    expect(screenState()).toEqual({ isQuietScreen: true, isBusyScreen: false })

    document.querySelector('input')!.value = '0812'
    expect(screenState().isBusyScreen).toBe(true)

    document.body.innerHTML = '<div data-quiet-update=""></div><div role="dialog"></div>'
    expect(screenState().isBusyScreen).toBe(true)

    document.body.innerHTML = '<main></main>'
    expect(screenState().isQuietScreen).toBe(false)
  })

  it('сборка не ставится — три попытки, дальше только плашка; у следующей счёт свой', () => {
    expect([takeTry(7), takeTry(7), takeTry(7), takeTry(7)]).toEqual([true, true, true, false])
    expect(takeTry(8)).toBe(true)
  })
})
