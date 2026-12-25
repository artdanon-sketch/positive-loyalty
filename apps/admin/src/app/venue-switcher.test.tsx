import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { t } from '../shared/i18n'
import { setNetworkView } from '../shared/network/use-network'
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
  { tenantId: KEFIR, brandName: 'Kefir' },
  { tenantId: SUSHI, brandName: 'Thainuki' },
]

/** Открыть выбор заведения и нажать строку. */
const pick = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t('venues.label')}`) }))
  const sheet = await screen.findByRole('dialog')
  fireEvent.click(await within(sheet).findByRole('button', { name: new RegExp(`^${name}`) }))
}

const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : input.toString()

const stub = (routes: Record<string, (init?: RequestInit) => Response>) => {
  const handler = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = urlOf(input).replace(/^https?:\/\/[^/]+\/v1/, '')
    return Promise.resolve(
      routes[path]?.(init) ?? json({ error: { code: 'X', message: 'x' } }, 404),
    )
  })
  vi.stubGlobal('fetch', handler)
  return handler
}

const callsTo = (handler: ReturnType<typeof stub>, path: string): number =>
  handler.mock.calls.filter(([input]) => urlOf(input).endsWith(path)).length

afterEach(() => {
  vi.unstubAllGlobals()
  setNetworkView('all')
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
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

    await pick('Thainuki')

    await waitFor(() => {
      expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${SUSHI}`)
    })
    const body = api.mock.calls.find(([input]) => urlOf(input).endsWith('/switch'))?.[1]?.body
    expect(body).toBe(JSON.stringify({ tenantId: SUSHI }))
  })

  it('заведение одно — переключателя нет', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    const api = stub({
      '/auth/refresh': () => json(tokens(KEFIR)),
      '/auth/staff/venues': () => json(VENUES.slice(0, 1)),
      '/auth/staff/venues/access': () => json({ until: '2027-01-25T00:00:00.000Z' }),
    })
    render(<App />)
    await waitFor(() => {
      expect(callsTo(api, '/auth/staff/venues')).toBe(1)
    })
    expect(
      screen.queryByRole('button', { name: new RegExp(`^${t('venues.label')}`) }),
    ).not.toBeInTheDocument()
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
    await pick('Thainuki')

    await waitFor(() => {
      expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${SUSHI}`)
    })
    expect(callsTo(api, '/switch')).toBe(1)
  })
})

const TOTALS = {
  guests: 5,
  newGuests: 1,
  returned: 4,
  purchases: 500_000,
  receipts: 6,
  pointsEarned: 25_000,
  pointsSpent: 0,
}

const NETWORK = {
  period: 'today',
  totals: { ...TOTALS, guests: 8 },
  pointsHeld: 90_000,
  totalGuests: 126,
  days: [],
  venues: VENUES.map((venue) => ({ ...venue, totals: TOTALS })),
  events: [
    {
      id: 'e1',
      at: '2026-12-26T05:00:00.000Z',
      kind: 'JOINED',
      tenantId: SUSHI,
      venue: 'Thainuki',
      guestId: '00000000-0000-4000-8000-0000000000d4',
      guestName: 'Анна К.',
      points: 0,
      amount: null,
      title: null,
    },
  ],
}

const GUEST = '00000000-0000-4000-8000-0000000000d4'
const visits = { visitsTotal: 2, spentTotal: 200_000, lastVisitAt: '2026-12-26T05:00:00.000Z' }
const CARD = {
  guestId: GUEST,
  displayName: 'Анна К.',
  phone: '+66811111111',
  since: '2026-05-01T00:00:00.000Z',
  visitsTotal: 4,
  spentTotal: 400_000,
  averageCheck: 100_000,
  wallets: [{ points: 30_000, venues: ['Kefir', 'Thainuki'] }],
  venues: VENUES.map((venue) => ({ ...venue, ...visits })),
  timeline: [
    {
      id: 'o1',
      at: '2026-12-26T05:00:00.000Z',
      kind: 'ORDER',
      tenantId: SUSHI,
      points: 0,
      amount: 64_000,
      title: null,
      reversed: false,
      orderNumber: 425,
      items: [{ name: 'Том ям', qty: 2 }],
    },
    {
      id: 'p1',
      at: '2026-12-25T05:00:00.000Z',
      kind: 'PURCHASE',
      tenantId: KEFIR,
      points: 5_000,
      amount: 100_000,
      title: null,
      reversed: false,
      orderNumber: null,
      items: [],
    },
  ],
  timelineTruncated: false,
}

const networkRoutes = {
  '/auth/refresh': () => json(tokens(KEFIR)),
  '/auth/staff/venues': () => json(VENUES),
  '/auth/staff/venues/access': () => json({ until: '2027-01-25T00:00:00.000Z' }),
  '/pos/me': () => json({ displayName: 'Владелец', role: 'OWNER', venue: 'Kefir', stats: null }),
  '/admin/network/overview?period=today': () => json(NETWORK),
  '/admin/network/guests?limit=20&offset=0': () =>
    json({
      items: [
        {
          guestId: GUEST,
          displayName: CARD.displayName,
          phone: CARD.phone,
          points: 30_000,
          lastVisitAt: visits.lastVisitAt,
          venues: CARD.venues,
        },
      ],
      total: 1,
      all: 1,
      venues: VENUES.map((venue) => ({ ...venue, guests: 1 })),
    }),
  [`/admin/network/guests/${GUEST}?locale=ru`]: () => json(CARD),
}

describe('Вся сеть сразу', () => {
  it('ВЛАДЕЛЕЦ СЕТИ ПЕРВЫМ ВИДИТ ВСЕ ЗАВЕДЕНИЯ, А НЕ ОДНО', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    const api = stub(networkRoutes)
    render(<App />)

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Сегодня 8 гостей, 1 из них впервые' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kefir/ })).toBeInTheDocument()
    expect(screen.getByText(`Thainuki. ${t('overview.feed.joined')}`)).toBeInTheDocument()
    expect(callsTo(api, '/admin/overview?period=today')).toBe(0)
  })

  it('СПИСОК ЗАВЕДЕНИЙ НЕ ПРИШЁЛ — ПОКАЗЫВАЕМ СВОЁ, А НЕ ПУСТОЙ ЭКРАН', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    stub({
      ...networkRoutes,
      '/auth/staff/venues': () => json({ error: { code: 'X', message: 'x' } }, 500),
      '/admin/overview?period=today': () => json(NETWORK),
    })
    render(<App />)
    expect(await screen.findByText(t('overview.fact.purchases'))).toBeInTheDocument()
  })

  it('РАЗДЕЛ У КАЖДОГО ЗАВЕДЕНИЯ СВОЙ — ГОВОРИМ, ЧЕЙ ОТКРЫТ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/offers')
    stub(networkRoutes)
    render(<App />)
    expect(await screen.findByText(/Сейчас открыто: Kefir\./)).toBeInTheDocument()
  })

  it('ГОСТЬ СЕТИ: ЛЕНТА ПО ЗАВЕДЕНИЯМ, СОСТАВ — У ЗАКАЗА С САЙТА', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/guests')
    stub(networkRoutes)
    render(<App />)

    expect(await screen.findByText('Том ям × 2')).toBeInTheDocument()
    expect(screen.getByText(/^Чек 1\s000 ฿$/)).toBeInTheDocument()

    const history = screen.getByRole('region', { name: t('guestCard.timeline.title') })
    fireEvent.click(within(history).getByRole('button', { name: 'Kefir' }))
    expect(screen.queryByText('Том ям × 2')).not.toBeInTheDocument()
  })

  it('ПОДАРИТЬ МОЖНО ТОЛЬКО ОТ ВЫБРАННОГО ЗАВЕДЕНИЯ — И ТОЛЬКО В НЁМ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/guests')
    const api = stub({
      ...networkRoutes,
      '/auth/staff/venues/switch': () => json(tokens(SUSHI)),
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: t('gift.open') }))
    const sheet = await screen.findByRole('dialog')
    // Заведений два — ни одно не выбрано за человека.
    expect(within(sheet).getByRole('button', { name: t('networkGuest.choose') })).toBeDisabled()

    fireEvent.click(within(sheet).getByRole('button', { name: /^Thainuki/ }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Продолжить от Thainuki' }))

    await waitFor(() => {
      expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${SUSHI}`)
    })
    const switched = api.mock.calls.find(([input]) => urlOf(input).endsWith('/switch'))?.[1]
    expect(switched?.body).toBe(JSON.stringify({ tenantId: SUSHI }))
    // Из режима сети ничего не записывали.
    const writes = api.mock.calls.filter(
      ([input, init]) => urlOf(input).includes('/admin/') && init?.method === 'POST',
    )
    expect(writes).toHaveLength(0)
  })
})

describe('Гости: что остаётся от прежнего выбора', () => {
  const venueGuest = (guestId: string, displayName: string) => ({
    membershipId: `m-${guestId}`,
    guestId,
    displayName,
    phone: null,
    mode: 'RESIDENT',
    pointsBalance: 0,
    visitsTotal: 1,
    spentTotal: 0,
    lastVisitAt: null,
    isControlGroup: false,
    source: 'STAFF',
    firstVisitAt: null,
    tier: null,
  })

  it('«ВСЕ ЗАВЕДЕНИЯ» СО СРЕЗА ОТКРЫВАЕТ ВСЮ СЕТЬ, А НЕ ТОТ ЖЕ СРЕЗ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/guests?sleeping=60')
    stub(networkRoutes)
    render(<App />)

    await pick(t('venues.all'))
    expect(await screen.findByText(t('guests.network.subtitle'))).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('НОВЫЙ ПОИСК ЗАБЫВАЕТ, ЗАЧЕМ ОТКРЫВАЛИ ПРЕЖНЕГО ГОСТЯ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', `/guests?guest=${GUEST}&do=gift`)
    setNetworkView('one')
    stub({
      ...networkRoutes,
      '/admin/guests?limit=20&offset=0': () =>
        json({ items: [venueGuest(GUEST, 'Анна')], total: 1 }),
    })
    render(<App />)

    fireEvent.change(await screen.findByRole('searchbox', { name: t('guests.search.label') }), {
      target: { value: 'Олег' },
    })
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get('q')).toBe('Олег')
    })
    expect(new URLSearchParams(window.location.search).get('do')).toBeNull()
  })

  it('КОСНУЛИСЬ КАРТОЧКИ СЕТИ — ГОСТЬ ЗАКРЕПЛЁН В АДРЕСЕ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/guests')
    stub(networkRoutes)
    render(<App />)

    fireEvent.pointerDown(await screen.findByRole('button', { name: t('gift.open') }))
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get('guest')).toBe(GUEST)
    })
  })
})

describe('Подключить приложение кодом из POSik', () => {
  it('ВОШЛИ ПАРОЛЕМ — ВМЕСТО МОЛЧАНИЯ ПУТЬ КО ВСЕМ ЗАВЕДЕНИЯМ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    stub({
      ...networkRoutes,
      '/auth/staff/venues': () => json(VENUES.slice(0, 1)),
      '/auth/staff/venues/access': () => json({ until: null }),
    })
    render(<App />)

    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp(`^${t('venues.label')}`) }),
    )
    fireEvent.click(await screen.findByRole('button', { name: t('venues.connect') }))
    expect(
      await screen.findByRole('heading', { level: 1, name: t('connect.title') }),
    ).toBeInTheDocument()
  })

  it('КОД ПРИНЯТ — ЖДЁТ ПОДТВЕРЖДЕНИЯ, И ТОЛЬКО ПОТОМ ВХОДИТ', async () => {
    window.history.replaceState(null, '', '/connect')
    let asked = 0
    const api = stub({
      '/auth/owner-app/claim': () =>
        json({ claimToken: 'k'.repeat(43), expiresAt: '2099-01-01T00:00:00.000Z' }),
      // Первый ответ — сбой сервера: код ещё жив, ожидание продолжается.
      '/auth/owner-app/redeem': () =>
        (asked += 1) === 1
          ? json({ error: { code: 'X', message: 'сбой' } }, 502)
          : json({ tokens: tokens(KEFIR) }),
    })
    render(<App />)

    fireEvent.change(await screen.findByLabelText(t('connect.code')), {
      target: { value: '4827 1093' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('connect.submit') }))

    expect(await screen.findByText(t('connect.waiting'))).toBeInTheDocument()
    const body = api.mock.calls.find(([input]) => urlOf(input).endsWith('/claim'))?.[1]?.body
    expect(body).toBe(JSON.stringify({ code: '48271093' }))
    expect(window.localStorage.getItem(REFRESH)).toBeNull()

    await waitFor(
      () => {
        expect(window.localStorage.getItem(REFRESH)).toBe(`refresh-${KEFIR}`)
      },
      { timeout: 4_800 },
    )
  })

  it('НЕВЕРНЫЙ КОД — ПРИЧИНА СЛОВАМИ СЕРВЕРА, ПОЛЕ ОСТАЁТСЯ', async () => {
    window.history.replaceState(null, '', '/connect')
    stub({
      '/auth/owner-app/claim': () =>
        json({ error: { code: 'OWNER_CODE_INVALID', message: 'Код не подошёл' } }, 400),
    })
    render(<App />)

    fireEvent.change(await screen.findByLabelText(t('connect.code')), {
      target: { value: '11112222' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('connect.submit') }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Код не подошёл')
  })

  it('ОДИН ТЕЛЕФОН: БРАУЗЕР ВЫГРУЗИЛ ВКЛАДКУ, ПОКА БЫЛИ В ПРИЛОЖЕНИИ, — ВОПРОС НА МЕСТЕ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/connect-app')
    const id = '00000000-0000-4000-8000-0000000000e6'
    let status = 'WAITING'
    const api = stub({
      ...networkRoutes,
      '/auth/staff/owner-codes': () =>
        json({ id, code: '48271093', expiresAt: '2099-01-01T00:00:00.000Z' }, 201),
      [`/auth/staff/owner-codes/${id}`]: () => json({ status, device: 'Android, Pixel 8' }),
      [`/auth/staff/owner-codes/${id}/decision`]: () => json({ status: 'DONE', device: null }),
    })
    const first = render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: t('connectApp.show') }))
    expect(await screen.findByText('4827 1093')).toBeInTheDocument()

    first.unmount()
    status = 'ENTERED'
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: t('connectApp.allow') }))
    expect(await screen.findByText(t('connectApp.done'))).toBeInTheDocument()
    // Второй код не просили: он погасил бы уже введённый.
    expect(callsTo(api, '/auth/staff/owner-codes')).toBe(1)
    await waitFor(() => {
      expect(window.sessionStorage.getItem('positive.owner-code')).toBeNull()
    })
  })

  it('НА СТРАНИЦЕ ИЗ POSIK ВИДНО, КАКОЙ ТЕЛЕФОН ПРОСИТСЯ, И МОЖНО ОТКАЗАТЬ', async () => {
    window.localStorage.setItem(REFRESH, 'старый')
    window.history.replaceState(null, '', '/connect-app')
    const id = '00000000-0000-4000-8000-0000000000e5'
    const api = stub({
      ...networkRoutes,
      '/auth/staff/owner-codes': () =>
        json({ id, code: '48271093', expiresAt: '2099-01-01T00:00:00.000Z' }, 201),
      [`/auth/staff/owner-codes/${id}`]: () =>
        json({ status: 'ENTERED', device: 'Android, Pixel 8' }),
      [`/auth/staff/owner-codes/${id}/decision`]: () => json({ status: 'CLOSED', device: null }),
    })
    render(<App />)

    // Приложения на телефоне может ещё не быть — где его взять, сказано до кода.
    expect(await screen.findByRole('link', { name: t('connectApp.download') })).toHaveAttribute(
      'href',
      'https://get.pro-positive.com/bonusok/#owner',
    )
    fireEvent.click(await screen.findByRole('button', { name: t('connectApp.show') }))
    expect(await screen.findByRole('alertdialog', { name: /Android, Pixel 8/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: t('connectApp.refuse') }))
    expect(await screen.findByText(t('connectApp.refused'))).toBeInTheDocument()
    const body = api.mock.calls.find(([input]) => urlOf(input).endsWith('/decision'))?.[1]?.body
    expect(body).toBe(JSON.stringify({ allow: false }))
  })
})
