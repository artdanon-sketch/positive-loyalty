import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AdminGuestRow, AdminVisitCard } from '@positive/contracts'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SectionTabs } from '../../app/section-tabs'
import { AuthContext } from '../../shared/auth/auth-context'
import type { AuthContextValue } from '../../shared/auth/auth-context'
import { NO_GIFT } from '../../shared/gift/gift-draft'
import { GiftPicker } from '../../shared/gift/gift-picker'
import { LanguageProvider } from '../../shared/i18n'
import { GuestList } from '../guests/components/guest-list'
import { OverviewPage } from '../overview/Page'
import { posTabs } from '../pos/pos-tabs'
import { PosPage } from '../pos/Page'
import { SettingsPage } from '../settings/Page'

/** Бэк-офис и касса заведения с одной карточкой посещений. docs/02, раздел 3.13. */

const VISITS: AdminVisitCard = {
  card: { isActive: true, needed: 9, countBy: 'OPTION', withPoints: false },
  services: [],
}
const RULES = {
  mode: 'CASHBACK',
  baseEarnRate: 0,
  baseRedeemRate: 0,
  pointsExpireDays: null,
  cashierRules: { requireReceiptNumber: false, maxManualAmount: null, allowManualEntry: true },
}
const WHO = { guestId: '00000000-0000-4000-8000-0000000000a1', name: 'Анна' }

const show = (page: ReactElement, at = '/', card: AdminVisitCard['card'] = VISITS.card): void => {
  const answers: Readonly<Record<string, unknown>> = {
    '/admin/visit-card/activity': {
      marks30: 12,
      giftsWaiting: 1,
      giftsGiven: 3,
      guests: [{ guest: WHO, done: 5, giftsWaiting: 1, lastAt: '2026-12-27T03:00:00.000Z' }],
      marks: [],
      gifts: [],
    },
    '/admin/visit-card': { ...VISITS, card },
    '/pos/visit-card': { card, services: [] },
    '/pos/config': { allowInvite: true, showOwnHistory: true },
    '/pos/me': {
      displayName: 'Нок',
      role: 'CASHIER',
      venue: 'Салон',
      stats: { shiftRevenue: 0, shiftCount: 0, rating: 4.8 },
    },
    '/admin/settings/program': RULES,
    '/admin/settings': RULES,
  }
  const authFetch = vi.fn((path: string) => {
    const key = Object.keys(answers).find((start) => path.split('?')[0] === start)
    return key === undefined
      ? Promise.reject(new Error(`нет ответа для ${path}`))
      : Promise.resolve(answers[key])
  })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext.Provider
        value={
          {
            session: { subject: { tenantId: 'spa', staffId: 'own', role: 'OWNER' } },
            authFetch,
          } as unknown as AuthContextValue
        }
      >
        <LanguageProvider>
          <MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>
        </LanguageProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

vi.stubGlobal('matchMedia', () => ({
  matches: true,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
}))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('Заведение без баллов', () => {
  it('ОБЗОР: ОТМЕТКИ И ПОДАРКИ ВМЕСТО НУЛЕЙ О ЧЕКАХ И БАЛЛАХ', async () => {
    show(<OverviewPage />)
    expect(await screen.findByText('Отметок за 30 дней')).toBeVisible()
    expect(screen.getByText('5 из 9')).toBeVisible()
    expect(document.body).not.toHaveTextContent(/балл|Покупки/i)
  })

  it('НАСТРОЙКИ: НИ СТАВОК, НИ СТАТУСОВ, НИ НАГРАД БАЛЛАМИ; КАССА И СПИСОК ЗАВЕДЕНИЙ НА МЕСТЕ', async () => {
    show(<SettingsPage />)
    await screen.findByRole('button', { name: /Программа лояльности/ })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Реферальная/ })).toBeNull()
    })
    expect(screen.queryByRole('button', { name: /Мотивация/ })).toBeNull()
    expect(document.body).not.toHaveTextContent(/балл|начисл/i)
    cleanup()

    show(<SettingsPage />, '/?section=program')
    await screen.findByLabelText('Кассир находит гостя по телефону')
    await waitFor(() => {
      expect(screen.queryByLabelText(/до % чека/)).toBeNull()
    })
    expect(document.body).not.toHaveTextContent(/балл|начисл/i)
    cleanup()

    show(<SettingsPage />, '/?section=program', null)
    expect(await screen.findByLabelText(/до % чека/)).toBeVisible()
  })

  it('ВКЛАДКИ: НЕТ КАТАЛОГА ЗА БАЛЛЫ, ЕСТЬ КАРТОЧКА ПОСЕЩЕНИЙ', async () => {
    show(<SectionTabs section="offers" />)
    expect(await screen.findByRole('link', { name: 'Карточка посещений' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Каталог подарков' })).toBeNull()
    expect(screen.queryAllByRole('link')).toHaveLength(3)
  })

  it('список гостей: визиты на месте баллов', () => {
    const row = {
      membershipId: 'm',
      guestId: WHO.guestId,
      displayName: 'Анна',
      phone: null,
      pointsBalance: 0,
      visitsTotal: 5,
      spentTotal: 0,
      lastVisitAt: null,
    } as unknown as AdminGuestRow
    const list = (points: boolean): ReactElement => (
      <GuestList rows={[row]} selectedId={null} filters={{}} points={points} onOpen={vi.fn()} />
    )
    show(list(false))
    expect(screen.getByRole('button')).toHaveTextContent('5 визитов')
    expect(screen.getByRole('button')).not.toHaveTextContent('Баллы')
    cleanup()
    show(list(true))
    expect(screen.getByRole('button')).toHaveTextContent('Баллы')
  })

  it('подарок к рассылке — без баллов', () => {
    const pick = (points: boolean): ReactElement => (
      <GiftPicker id="x" draft={NO_GIFT} problem={null} points={points} onChange={vi.fn()} />
    )
    show(pick(false))
    expect(screen.queryByRole('option', { name: 'Баллы' })).toBeNull()
    cleanup()
    show(pick(true))
    expect(screen.getByRole('option', { name: 'Баллы' })).toBeInTheDocument()
  })

  it('КАССА: ИСТОРИИ ЧЕКОВ НЕТ; В ПРОФИЛЕ — ОЦЕНКА, А НЕ ВЫРУЧКА', async () => {
    expect(posTabs({ allowInvite: true, showOwnHistory: true }, false)).toEqual([
      'sale',
      'invite',
      'profile',
    ])
    show(<PosPage />)
    await waitFor(() => {
      expect(screen.getAllByRole('tab')).toHaveLength(3)
    })
    screen.getAllByRole('tab')[2]?.click()
    expect(await screen.findByText(/4,8/)).toBeVisible()
    expect(screen.queryByText(/Выручка/)).toBeNull()
    expect(document.body).not.toHaveTextContent(/балл/i)
  })
})
