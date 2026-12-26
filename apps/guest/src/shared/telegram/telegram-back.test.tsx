import { act, cleanup, render } from '@testing-library/react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TelegramBack } from './telegram-back'

const pressed = new Set<() => void>()
beforeEach(() => {
  vi.stubGlobal('Telegram', {
    WebApp: {
      isVersionAtLeast: () => true,
      BackButton: {
        show: vi.fn(),
        hide: vi.fn(),
        onClick: (fn: () => void) => pressed.add(fn),
        offClick: (fn: () => void) => pressed.delete(fn),
      },
    },
  })
})

const open = async (path: string) => {
  window.history.replaceState({ idx: 0 }, '', '/')
  const router = createBrowserRouter([{ path: '*', element: <TelegramBack /> }])
  render(<RouterProvider router={router} />)
  if (path !== '/') {
    await act(() => router.navigate(path))
  }
}

afterEach(() => {
  cleanup()
  pressed.clear()
  vi.unstubAllGlobals()
})

it('вложенный экран — кнопка есть, на карте — нет', async () => {
  await open('/history')
  expect(pressed.size).toBe(1)
  cleanup()

  await open('/')
  expect(pressed.size).toBe(0)
})

it('/order без экрана заказа («связь потерялась») — кнопка есть и ведёт на карту', async () => {
  await open('/order')
  expect(pressed.size).toBe(1)
  await act(async () => {
    pressed.forEach((fn) => {
      fn()
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(window.location.pathname).toBe('/')
})
