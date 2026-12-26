import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../../app/providers/i18n-provider'
import ru from '../../shared/i18n/locales/ru.json'
import { giftWaiting, readGift } from '../../shared/invite/pending-gift'
import { captureInvite, readInvite } from '../../shared/invite/pending-invite'
import { Page } from './Page'

/** Подарок по одноразовой ссылке: от адреса до строки «добавлен» и что бывает при отказе. */
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../shared/session/session-context', () => ({
  useSession: () => ({ authGet: api.get, authPost: api.post, session: {} }),
}))

const VENUE = '33333333-3333-4333-8333-333333333333'
const KEY = 'AbCdEfGhIjKlMnOpQrStUv'
const ITEM = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'IRA20',
  kind: 'pct',
  percent: 20,
  amount: null,
  gift: null,
  minOrder: 0,
  venues: ['Kefir'],
  startsOn: null,
  endsOn: null,
  status: 'active',
  balance: null,
  freeDelivery: false,
  withPoints: false,
  firstOrderOnly: false,
  channels: ['till'],
}

const open = (search: string): void => {
  window.history.replaceState(null, '', `/${search}`)
  captureInvite()
}

const show = (): void => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem('positive.guest.locale', 'ru')
  api.get.mockReset().mockResolvedValue({ state: 'ready', items: [] })
  api.post.mockReset()
})
afterEach(cleanup)

describe('Подарок по ссылке', () => {
  it('ЗАПОМИНАЕТСЯ ДО ВХОДА, АДРЕС ОЧИЩАЕТСЯ, ПРИГЛАШЕНИЕМ ДРУГА НЕ СЧИТАЕТСЯ', () => {
    open(`?lang=th&venue=${VENUE}&gift=${KEY}`)

    expect(readGift()).toEqual({ tenantId: VENUE, key: KEY })
    expect(giftWaiting()).toBe(true)
    expect(readInvite()).toBeNull()
    expect(window.location.search).toBe('?lang=th')
  })

  it('ДОБАВЛЕН САМ: «ОТ ДАНИЛА», КОД В СПИСКЕ, КЛЮЧ ЗАБЫТ', async () => {
    open(`?venue=${VENUE}&gift=${KEY}`)
    api.post.mockResolvedValue({ ok: true, already: false, senderName: 'Данил', item: ITEM })
    api.get.mockResolvedValue({ state: 'ready', items: [ITEM] })
    show()

    expect(await screen.findByText('Данил дарит вам промокод — он уже в вашей карте.')).toBeTruthy()
    expect(await screen.findByText('IRA20')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post.mock.calls[0]?.slice(0, 2)).toEqual([
      '/guest/promo-codes/invite',
      { tenantId: VENUE, key: KEY },
    ])
    expect(readGift()).toBeNull()
  })

  it('УЖЕ ЗАБРАЛИ — СЛОВАМИ, И КЛЮЧ ЗАБЫТ', async () => {
    open(`?venue=${VENUE}&gift=${KEY}`)
    api.post.mockResolvedValue({ ok: false, problem: 'bound_other' })
    show()

    expect(await screen.findByText(ru['promoCodes.problem.bound_other'])).toBeTruthy()
    expect(readGift()).toBeNull()
  })

  it('НЕТ ТЕЛЕФОНА В КАРТЕ — КЛЮЧ ЦЕЛ: ПОДТВЕРДИТ НОМЕР И ЗАБЕРЁТ', async () => {
    open(`?venue=${VENUE}&gift=${KEY}`)
    api.post.mockResolvedValue({ ok: false, problem: 'need_phone' })
    show()

    expect(await screen.findByText(ru['promoCodes.problem.need_phone'])).toBeTruthy()
    expect(screen.getByRole('button', { name: ru['promoCodes.invite.retry'] })).toBeTruthy()
    expect(readGift()).not.toBeNull()
  })

  it('КАССА МОЛЧИТ — КЛЮЧ ЦЕЛ, «ПОВТОРИТЬ» СРАБАТЫВАЕТ, С КАРТЫ СЮДА ЗАНОВО НЕ УВОДИТ', async () => {
    open(`?venue=${VENUE}&gift=${KEY}`)
    api.post.mockResolvedValueOnce({ ok: false, problem: 'unavailable' })
    show()

    const retry = await screen.findByRole('button', { name: ru['promoCodes.invite.retry'] })
    expect(readGift()).not.toBeNull()
    expect(giftWaiting()).toBe(false)

    api.post.mockResolvedValue({ ok: true, already: true, senderName: null, item: ITEM })
    fireEvent.click(retry)
    await waitFor(() => {
      expect(readGift()).toBeNull()
    })
    expect(await screen.findByText(ru['promoCodes.invite.already'])).toBeTruthy()
  })
})
