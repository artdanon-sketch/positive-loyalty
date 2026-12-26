import { act, cleanup, render } from '@testing-library/react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

import { TelegramBack } from './telegram-back'

const pressed = new Set<() => void>()
const telegram = (modern: boolean): void => {
  vi.stubGlobal('Telegram', {
    WebApp: {
      isVersionAtLeast: () => modern,
      BackButton: {
        show: vi.fn(),
        hide: vi.fn(),
        onClick: (fn: () => void) => pressed.add(fn),
        offClick: (fn: () => void) => pressed.delete(fn),
      },
    },
  })
}

const open = async (path: string) => {
  window.history.replaceState({ idx: 0 }, '', '/')
  const router = createBrowserRouter([{ path: '*', element: <TelegramBack /> }])
  render(<RouterProvider router={router} />)
  await act(() => router.navigate(path))
}

afterEach(() => {
  cleanup()
  pressed.clear()
  vi.unstubAllGlobals()
})

it('вложенный экран — кнопка наша; на экране заказа ею распоряжается он сам', async () => {
  telegram(true)
  await open('/history')
  expect(pressed.size).toBe(1)
  cleanup()

  await open('/order')
  expect(pressed.size).toBe(0)
})

it('старый клиент: на экране заказа своя полоска, шаг назад — общий', async () => {
  telegram(false)
  await open('/order')
  expect(pressed.size).toBe(1)
})
