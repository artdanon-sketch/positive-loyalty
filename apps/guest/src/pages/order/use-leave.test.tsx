import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useLeave } from './use-leave'

const navigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useLocation: () => ({}),
}))

beforeEach(() => {
  vi.useFakeTimers()
  navigate.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

it('в истории шаги сайта — шагает, пока адрес не сменится, и ни шагом больше', () => {
  window.history.replaceState({ idx: 1 }, '', '/order')
  const { result } = renderHook(() => useLeave())
  act(() => {
    result.current.leave()
  })
  expect(navigate.mock.calls).toEqual([[-1]])

  // Первый шаг закрыл блюдо сайта: адрес прежний.
  vi.advanceTimersByTime(300)
  expect(navigate).toHaveBeenCalledTimes(2)

  // Адрес сменился, экран ещё не снят.
  window.history.replaceState({ idx: 0 }, '', '/')
  vi.advanceTimersByTime(3_000)
  expect(navigate).toHaveBeenCalledTimes(2)
})

it('шагать некуда — карта вместо текущей записи', () => {
  window.history.replaceState({ idx: 0 }, '', '/order')
  const { result } = renderHook(() => useLeave())
  act(() => {
    result.current.leave()
  })
  expect(navigate).toHaveBeenCalledWith('/', { replace: true })
})
