import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { t } from '../shared/i18n'
import { App } from './App'

/** Переключатель заведения владельца сети (16.12.2026). Границы доступа проверяет API. */

const KEFIR = '00000000-0000-4000-8000-0000000000a1'
const SUSHI = '00000000-0000-4000-8000-0000000000b2'
const REFRESH = 'positive.admin.refresh'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const tokens = (tenantId: string, role = 'OWNER') => ({
  accessToken: `access-${tenantId}`,
  refreshToken: `refresh-${tenantId}`,
  expiresIn: 28_800,
  subject: {
    staffId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Владелец',
    role,
    tenantId,
  },
})

const VENUES = [
  { tenantId: KEFIR, brandName: 'Kefir', current: true },
  { tenantId: SUSHI, brandName: 'Thainuki', current: false },
]

const stub = (routes: Record<string, (init?: RequestInit) => Response>) => {
  const handler = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString()
    const path = url.replace(/^https?:\/\/[^/]+\/v1/, '')
    return Promise.resolve(
      routes[path]?.(init) ?? json({ error: { code: 'X', message: 'x' } }, 404),
    )
  })
  vi.stubGlobal('fetch', handler)
  return handler
}

const callsTo = (handler: ReturnType<typeof stub>, path: string): number =>
  handler.mock.calls.filter(([input]) => {
    const url = input instanceof Request ? input.url : input.toString()
    return url.endsWith(path)
  }).length

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('Переключатель заведения', () => {
  it('владелец сети выбирает другое заведение — уходит в него новой сессией', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    const api = stub({
      '/auth/refresh': () => json(tokens(KEFIR)),
      '/auth/staff/venues': () => json(VENUES),
      '/auth/staff/venues/switch': () => json(tokens(SUSHI)),
    })
    render(<App />)

    const select = await screen.findByRole('combobox', { name: t('venues.label') })
    expect(select).toHaveValue(KEFIR)
    fireEvent.change(select, { target: { value: SUSHI } })

    await waitFor(() => {
      expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${SUSHI}`)
    })
    const body = api.mock.calls.find(([input]) =>
      (input instanceof Request ? input.url : input.toString()).endsWith('/switch'),
    )?.[1]?.body
    expect(body).toBe(JSON.stringify({ tenantId: SUSHI }))
  })

  it('заведение одно — переключателя нет', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    const api = stub({
      '/auth/refresh': () => json(tokens(KEFIR)),
      '/auth/staff/venues': () => json(VENUES.slice(0, 1)),
    })
    render(<App />)
    await waitFor(() => {
      expect(callsTo(api, '/auth/staff/venues')).toBe(1)
    })
    expect(screen.queryByRole('combobox', { name: t('venues.label') })).not.toBeInTheDocument()
  })

  it('менеджеру список заведений даже не запрашивается', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    const api = stub({ '/auth/refresh': () => json(tokens(KEFIR, 'MANAGER')) })
    render(<App />)
    await screen.findByRole('link', { name: t('nav.guests') })
    expect(callsTo(api, '/auth/staff/venues')).toBe(0)
  })

  it('в соседней вкладке сменили заведение — начатый запрос не повторяется от чужого имени', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    let refreshed = 0
    const api = stub({
      // Первое обновление — вход в Kefir; второе приходит уже с refresh соседней вкладки.
      '/auth/refresh': () => json(tokens((refreshed += 1) === 1 ? KEFIR : SUSHI)),
      '/auth/staff/venues': () => json(VENUES),
      '/auth/staff/venues/switch': () =>
        json({ error: { code: 'UNAUTHORIZED', message: 'истёк' } }, 401),
    })
    render(<App />)
    const select = await screen.findByRole('combobox', { name: t('venues.label') })
    fireEvent.change(select, { target: { value: SUSHI } })

    await waitFor(() => {
      expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${SUSHI}`)
    })
    expect(callsTo(api, '/switch')).toBe(1)
  })
})
