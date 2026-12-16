import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../app/App'
import { t } from '../../shared/i18n'
import { readTabletKey, writeTabletKey } from '../../shared/tablet/tablet-key'

/** Планшет кассира: подключение кодом и вход по имени. Границы доступа проверяет API. */

const NOK = '00000000-0000-4000-8000-0000000000c1'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const ROSTER = {
  venue: 'Kefir',
  label: 'Планшет у стойки',
  staff: [{ id: NOK, displayName: 'Нок' }],
}

const TOKENS = {
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresIn: 28_800,
  subject: {
    staffId: NOK,
    displayName: 'Нок',
    role: 'CASHIER',
    tenantId: '00000000-0000-4000-8000-0000000000a1',
  },
}

const refusal = (code: string, message: string): Response => json({ error: { code, message } }, 401)

const stub = (routes: Record<string, () => Response>) => {
  const handler = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString()
    const path = url.replace(/^https?:\/\/[^/]+\/v1/, '')
    return Promise.resolve(
      routes[path]?.() ?? json({ error: { code: 'X', message: 'нет такого пути' } }, 404),
    )
  })
  vi.stubGlobal('fetch', handler)
  return handler
}

const bodyOf = (handler: ReturnType<typeof stub>, path: string): unknown => {
  const call = handler.mock.calls.find(([input]) => {
    const url = input instanceof Request ? input.url : input.toString()
    return url.endsWith(path)
  })
  return JSON.parse((call?.[1]?.body ?? 'null') as string)
}

const press = (...keys: string[]): void => {
  for (const key of keys) {
    fireEvent.click(screen.getByRole('button', { name: key }))
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/login')
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Подключить планшет', () => {
  it('код из ссылки уходит на сервер по кнопке, из адреса стирается, ключ запоминается', async () => {
    window.history.replaceState(null, '', '/tablet#code=ABCD2345')
    const handler = stub({
      '/auth/tablet/pair': () => json({ tabletKey: 'ключ' }),
      '/auth/tablet/staff': () => json(ROSTER),
    })
    render(<App />)

    const connect = await screen.findByRole('button', { name: t('tablet.submit') })
    expect(window.location.hash).toBe('')
    // Открыть ссылку — ещё не подключить: код одноразовый.
    expect(handler).not.toHaveBeenCalled()

    fireEvent.click(connect)

    expect(await screen.findByRole('button', { name: /Нок/ })).toBeInTheDocument()
    expect(bodyOf(handler, '/auth/tablet/pair')).toEqual({ code: 'ABCD2345' })
    expect(readTabletKey()).toBe('ключ')
  })
})

describe('Вход на подключённом планшете', () => {
  beforeEach(() => {
    writeTabletKey('ключ')
  })

  it('имя и PIN с экранной клавиатуры открывают кассу', async () => {
    const handler = stub({
      '/auth/tablet/staff': () => json(ROSTER),
      '/auth/tablet/login': () => json(TOKENS),
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /Нок/ }))
    const enter = screen.getByRole('button', { name: t('login.submit') })
    expect(enter).toBeDisabled()
    press('4', '8', '2', '9', t('tablet.erase'), '1')
    fireEvent.click(enter)

    await waitFor(() => {
      expect(window.location.pathname).toBe('/pos')
    })
    expect(bodyOf(handler, '/auth/tablet/login')).toEqual({
      tabletKey: 'ключ',
      staffId: NOK,
      pin: '4821',
    })
  })

  it('неверный PIN: текст сервера и пустое поле, имя не сбрасывается', async () => {
    stub({
      '/auth/tablet/staff': () => json(ROSTER),
      '/auth/tablet/login': () => refusal('PIN_INVALID', 'PIN не подошёл'),
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /Нок/ }))
    press('4', '8', '2', '2')
    press(t('login.submit'))

    expect(await screen.findByText('PIN не подошёл')).toBeInTheDocument()
    expect(screen.getByLabelText('Нок · PIN')).toHaveValue('')
  })

  it('отключённый планшет говорит почему и забывает ключ только по кнопке', async () => {
    stub({ '/auth/tablet/staff': () => refusal('TABLET_REVOKED', 'Планшет отключён') })
    render(<App />)

    expect(await screen.findByText('Планшет отключён')).toBeInTheDocument()
    expect(readTabletKey()).toBe('ключ')

    press(t('tablet.reconnect'))

    expect(await screen.findByLabelText(t('tablet.code'))).toBeInTheDocument()
    expect(readTabletKey()).toBeNull()
  })

  it('владелец на этом же планшете входит почтой', async () => {
    stub({ '/auth/tablet/staff': () => json(ROSTER) })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: t('tablet.other') }))

    expect(screen.getByLabelText(t('login.email'))).toBeInTheDocument()
  })
})
