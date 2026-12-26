import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { GuestWallet, ListedVenue, WalletMembership } from '@positive/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Page as CardsPage } from '../pages/cards/Page'
import { NewVenuesStrip } from '../pages/card/components/new-venues-strip'
import { Page as HomePage } from '../pages/card/Page'
import { Page as ProfilePage } from '../pages/profile/Page'
import { Page as SpendPage } from '../pages/spend/Page'
import { Page as VenuesPage } from '../pages/venues/Page'
import {
  forgetLastCard,
  lastCardKeeper,
  readLastCard,
  setLastCardOwner,
} from '../shared/errors/last-card'
import { dictionaries } from '../shared/i18n/dictionaries'
import { I18nContext } from '../shared/i18n/i18n-context'
import { ThemeContext } from '../shared/theme/theme-context'
import { SessionContext } from '../shared/session/session-context'
import type { SessionContextValue } from '../shared/session/session-context'

/** Заведение без баллов — только карточка посещений. docs/02, раздел 3.13. */

const t = (key: keyof typeof dictionaries.ru): string => dictionaries.ru[key]
const SIRI = '55555555-5555-4555-8555-555555555555'
const KEFIR = '66666666-6666-4666-8666-666666666666'

const member = (more: Partial<WalletMembership>): WalletMembership => ({
  tenantId: SIRI,
  brandName: 'Салон',
  points: 0,
  visitsTotal: 5,
  lastVisitAt: null,
  isControlGroup: false,
  expiring: null,
  tier: null,
  nextTier: null,
  inviteReward: null,
  visits: { isActive: true, withPoints: false, needed: 9, done: 5, gifts: 1 },
  ...more,
})
const kefir = member({ tenantId: KEFIR, brandName: 'Kefir', points: 24_000, visits: null })

const listed = (more: Partial<ListedVenue>): ListedVenue => ({
  tenantId: SIRI,
  brandName: 'Салон',
  brand: { color: null, logo: null, cover: null },
  vertical: 'SPA',
  category: null,
  address: null,
  point: null,
  mode: 'CASHBACK',
  earnRate: 0,
  welcome: null,
  orderUrl: null,
  rating: null,
  points: null,
  offer: null,
  visits: { isActive: true, withPoints: false, needed: 9 },
  ...more,
})

const show = (
  page: ReactElement,
  memberships: readonly WalletMembership[],
  venues: readonly ListedVenue[] = [],
): void => {
  const wallet: GuestWallet = { totalPoints: 0, memberships: [...memberships], vouchers: [] }
  const answers: Readonly<Record<string, unknown>> = {
    '/guest/wallet': wallet,
    '/guest/venue-list': { items: venues },
    '/guest/me/notices': { points: true },
    '/guest/savings': { saved: 0 },
  }
  const session = {
    status: 'ready',
    session: {
      accessToken: 'x',
      guest: { id: 'g', displayName: null, mode: 'RESIDENT', locale: 'ru' },
    },
    authGet: (path: string) => {
      const answer = Object.entries(answers).find(([start]) => path.startsWith(start))
      return answer === undefined
        ? Promise.reject(new Error(`нет ответа для ${path}`))
        : Promise.resolve(answer[1])
    },
    authPost: vi.fn(),
  } as unknown as SessionContextValue

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nContext.Provider value={{ locale: 'ru', setLocale: vi.fn() }}>
        <ThemeContext.Provider value={{ theme: 'light', toggleTheme: vi.fn() }}>
          <SessionContext.Provider value={session}>
            <MemoryRouter initialEntries={['/here']}>
              <Routes>
                <Route path="/here" element={page} />
                <Route path="*" element={<p>ушли на главную</p>} />
              </Routes>
            </MemoryRouter>
          </SessionContext.Provider>
        </ThemeContext.Provider>
      </I18nContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(cleanup)

describe('Заведение без баллов', () => {
  it('«МОИ КАРТЫ»: «5 ИЗ 9» И ПОДАРОК ВМЕСТО «0» И «ОТДЕЛЬНЫЙ СЧЁТ»; СОСЕД С БАЛЛАМИ — КАК БЫЛ', async () => {
    show(<CardsPage />, [member({}), kefir])

    const siri = await screen.findByRole('button', { name: /Салон/ })
    expect(siri).toHaveTextContent('5 из 9')
    expect(siri).toHaveTextContent(t('visits.gift'))
    expect(siri).not.toHaveTextContent(/балл|Отдельный/)
    const other = screen.getByRole('button', { name: /Kefir/ })
    expect(other).toHaveTextContent('240 баллов')
    expect(other).toHaveTextContent(t('cards.own'))
  })

  it('ГЛАВНАЯ: БАЛЛОВ НЕТ СРАЗУ, ДО ОТВЕТА САМОЙ КАРТОЧКИ', async () => {
    show(<HomePage />, [
      member({
        welcomePending: { trigger: 'ON_JOIN', amount: 5_000 },
        expiring: { points: 5_000, at: '2027-01-01T00:00:00.000Z' },
        isControlGroup: true,
      }),
    ])

    await screen.findByRole('button', { name: new RegExp(t('code.open')) })
    expect(screen.queryByText(t('card.points'))).toBeNull()
    expect(document.body).not.toHaveTextContent(/балл/i)
  })

  it('СПИСОК И ЛЕНТА: «КАЖДОЕ 10-Е — В ПОДАРОК»; С БАЛЛАМИ — ПРОЦЕНТ, КАК БЫЛ', async () => {
    const both = [
      listed({}),
      listed({ tenantId: KEFIR, brandName: 'Kefir', earnRate: 5, visits: null }),
    ]
    show(<NewVenuesStrip />, [], both)
    const rule = 'Каждое 10-е посещение — в подарок'
    expect(await screen.findByRole('link', { name: `Салон${rule}` })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Kefir5% баллами с каждой покупки' })).toBeVisible()
    cleanup()

    show(<VenuesPage />, [], both)
    const row = within(await screen.findByRole('region', { name: 'Салон' }))
    expect(row.getByText(rule)).toBeVisible()
    row.getByRole('button', { name: 'Салон' }).click()
    const sheet = within(await screen.findByRole('dialog', { name: 'Салон' }))
    expect(sheet.getByText(rule)).toBeVisible()
  })

  it('ЛЕНТА: ЛОГОТИП ЗАГРУЖЕН — ЛОГОТИП, НЕТ — БУКВА', async () => {
    const logo = { path: '/public/logo/kefir', edge: 'TILE' as const }
    show(<NewVenuesStrip />, [], [
      listed({}),
      listed({
        tenantId: KEFIR,
        brandName: 'Kefir',
        brand: { color: '#0a9be8', logo, cover: null },
      }),
    ] as ListedVenue[])

    const [siri, other] = await screen.findAllByRole('link', { name: /Салон|Kefir/ })
    expect(siri?.querySelector('.venue-logo')).toHaveTextContent('С')
    expect(other?.querySelector('.venue-logo img')?.getAttribute('src')).toContain(logo.path)
  })

  it('ПРОФИЛЬ: ТОЛЬКО ТАКИЕ ЗАВЕДЕНИЯ — ПРО ОТМЕТКИ; ЕСТЬ ХОТЬ ОДНО С БАЛЛАМИ — КАК БЫЛО', async () => {
    show(<ProfilePage />, [member({})])
    expect(await screen.findByText(t('pointsNotices.titleVisits'))).toBeVisible()
    expect(screen.queryByText(t('savings.zero'))).toBeNull()
    cleanup()

    show(<ProfilePage />, [member({}), kefir])
    expect(await screen.findByText(t('pointsNotices.title'))).toBeVisible()
    expect(await screen.findByText(t('savings.zero'))).toBeVisible()
  })

  it('«Как потратить баллы» по старой ссылке — на главную', async () => {
    show(<SpendPage />, [member({})])
    expect(await screen.findByText('ушли на главную')).toBeVisible()
  })

  it('без связи помним отметки, а не «0 баллов»', async () => {
    window.localStorage.setItem('positive.guest.refresh', 'x')
    setLastCardOwner('g')
    lastCardKeeper().wallet({ totalPoints: 0, memberships: [member({}), kefir], vouchers: [] })
    await waitFor(() => {
      expect(readLastCard()?.venues).toEqual([
        { name: 'Салон', points: 0, visits: { done: 5, needed: 9 } },
        { name: 'Kefir', points: 24_000 },
      ])
    })
    forgetLastCard()
  })
})
