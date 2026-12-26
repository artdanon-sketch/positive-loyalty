import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { GuestPromoCode, GuestPromoCodes, PromoCodeProblem } from '@positive/contracts'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../../app/providers/i18n-provider'
import ru from '../../shared/i18n/locales/ru.json'
import { PromoCodeTile } from './components/promo-code-tile'
import { Page } from './Page'

/** «Мои промокоды»: что видит гость и чем отвечает поле ввода. */
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../shared/session/session-context', () => ({
  useSession: () => ({ authGet: api.get, authPost: api.post, session: {} }),
}))

const code = (over: Partial<GuestPromoCode> = {}): GuestPromoCode => ({
  id: '11111111-1111-4111-8111-111111111111',
  code: 'SPRING20',
  kind: 'pct',
  percent: 20,
  amount: null,
  gift: null,
  minOrder: 50_000,
  venues: ['Kefir', 'ThaiNuki'],
  startsOn: null,
  endsOn: '2027-01-31',
  status: 'active',
  balance: null,
  freeDelivery: false,
  withPoints: false,
  firstOrderOnly: false,
  channels: ['till', 'site'],
  ...over,
})

const answer = (state: GuestPromoCodes['state'], items: GuestPromoCode[] = []): void => {
  api.get.mockResolvedValue({ state, items })
}

const show = (ui: ReactElement): void => {
  window.localStorage.setItem('positive.guest.locale', 'ru')
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  )
}

const enter = async (value: string): Promise<void> => {
  fireEvent.change(await screen.findByLabelText(ru['promoCodes.label']), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: ru['promoCodes.submit'] }))
}

beforeEach(() => {
  api.get.mockReset()
  api.post.mockReset()
})
afterEach(cleanup)

describe('страница промокодов', () => {
  it('«ЗАКАЗАТЬ С КОДОМ» ведёт на сайт заведения с кодом; у прошедшего и без сайта кнопки нет', async () => {
    const order = [{ venueId: 'v1', name: 'Kefir', url: 'https://kefir.asia/' }]
    answer('ready', [
      code({ order }),
      code({ id: '33333333-3333-4333-8333-333333333333', code: 'NOSITE' }),
      code({ id: '44444444-4444-4444-8444-444444444444', code: 'SOON', status: 'upcoming', order }),
    ])
    show(<Page />)

    const link = await screen.findByRole('link', { name: /Kefir, SPRING20/ })
    expect(link.getAttribute('href')).toBe('https://kefir.asia/?promo=SPRING20')
    expect(screen.getAllByText(ru['promoCodes.order'])).toHaveLength(1)
  })

  it('КОД, ВЫГОДА, ГДЕ, СРОК И ОСТАТОК БАЛАНСА', async () => {
    answer('ready', [
      code(),
      code({
        id: '22222222-2222-4222-8222-222222222222',
        code: 'GIFT300',
        kind: 'balance',
        percent: null,
        balance: { left: 15_000, total: 30_000, perOrderMax: null },
        withPoints: true,
      }),
    ])
    show(<Page />)

    expect(await screen.findByText('SPRING20')).toBeTruthy()
    expect(screen.getByText('Скидка 20% на заказ')).toBeTruthy()
    expect(screen.getAllByText('Kefir · ThaiNuki')).toHaveLength(2)
    expect(screen.getAllByText('Действует до 31.01.2027')).toHaveLength(2)
    expect(screen.getByText(/осталось.*150/)).toBeTruthy()
    expect(screen.getByText(ru['promoCodes.noPoints'])).toBeTruthy()
    expect(screen.getByText(ru['promoCodes.withPoints'])).toBeTruthy()
  })

  it('ТОЛЬКО В ЗАЛЕ ИЛИ ТОЛЬКО ДОСТАВКА — СТРОКОЙ; НЕЗНАКОМОЕ МЕСТО НЕ ПОКАЗЫВАЕМ', async () => {
    answer('ready', [
      code({ scope: 'hall' }),
      code({ id: '22222222-2222-4222-8222-222222222222', code: 'DOM', scope: 'away' }),
      code({ id: '33333333-3333-4333-8333-333333333333', code: 'ANY', scope: 'all' }),
      code({ id: '44444444-4444-4444-8444-444444444444', code: 'NEW', scope: 'moon' }),
    ])
    show(<Page />)
    expect(await screen.findByText('SPRING20')).toBeTruthy()
    expect(screen.getAllByText(ru['promoCodes.scope.hall'])).toHaveLength(1)
    expect(screen.getAllByText(ru['promoCodes.scope.away'])).toHaveLength(1)
  })

  it('ИСПОЛЬЗОВАННЫЕ И ПРОСРОЧЕННЫЕ — ОТДЕЛЬНО', async () => {
    answer('ready', [code({ status: 'used' })])
    show(<Page />)

    expect(await screen.findByText(ru['promoCodes.empty'])).toBeTruthy()
    const past = screen.getByText('SPRING20').closest('details')
    expect(past?.open).toBe(false)
    expect(past?.textContent).toContain(ru['promoCodes.status.used'])
  })

  it('ВВЕЛИ КОД — ОН В СПИСКЕ, ПОЛЕ ПУСТОЕ', async () => {
    answer('ready')
    api.post.mockResolvedValue({ ok: true, already: false, item: code() })
    show(<Page />)
    // Перечитывание вернёт уже привязанный код.
    await screen.findByText(ru['promoCodes.empty'])
    answer('ready', [code()])
    await enter(' spring20 ')

    expect(await screen.findByText(ru['promoCodes.added'])).toBeTruthy()
    expect(screen.getByText('SPRING20')).toBeTruthy()
    expect(api.post.mock.calls[0]?.[1]).toEqual({ code: 'spring20' })
    expect(screen.getByLabelText<HTMLInputElement>(ru['promoCodes.label']).value).toBe('')
  })

  it.each<PromoCodeProblem>([
    'not_found',
    'expired',
    'used',
    'bound_other',
    'need_phone',
    'too_many',
    'unavailable',
  ])('отказ %s — словами', async (problem) => {
    answer('ready')
    api.post.mockResolvedValue({ ok: false, problem })
    show(<Page />)
    await enter('BOSS')

    expect((await screen.findByRole('alert')).textContent).toBe(ru[`promoCodes.problem.${problem}`])
  })
})

describe('плитка на главной', () => {
  it('ЗАВЕДЕНИЯ НЕ НА POSITIVE — ПЛИТКИ НЕТ', async () => {
    answer('off')
    show(<PromoCodeTile />)
    await vi.waitFor(() => {
      expect(api.get).toHaveBeenCalled()
    })
    expect(screen.queryByText(ru['promoCodes.title'])).toBeNull()
  })

  it('КОДОВ НЕТ — ЗОВЁТ ВВЕСТИ', async () => {
    answer('ready')
    show(<PromoCodeTile />)
    expect(await screen.findByText(ru['promoCodes.tileEmpty'])).toBeTruthy()
  })
})
