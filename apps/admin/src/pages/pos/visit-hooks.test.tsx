import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { PosVisitCard, PosVisitGuest } from '@positive/contracts'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../shared/api/http'
import { AuthContext } from '../../shared/auth/auth-context'
import type { AuthContextValue } from '../../shared/auth/auth-context'
import { LanguageProvider } from '../../shared/i18n'
import { VisitPanel } from './components/visit-panel'
import { useVisitCard, useVisitGuest, useVisitMark } from './visit-hooks'
import { forgetWaitingForTests } from './visit-queue'

const SERVICE = '00000000-0000-4000-8000-0000000000c1'
const name = { ru: 'Тайский массаж', en: 'Thai massage', th: '' }

const CARD: PosVisitCard = {
  card: { isActive: true, needed: 9, countBy: 'OPTION', withPoints: false },
  services: [
    {
      id: SERVICE,
      section: name,
      name,
      options: [{ key: '60', minutes: 60, label: null, price: 30_000 }],
      counts: true,
      isActive: true,
      sortOrder: 0,
    },
  ],
}
const guest = (done: number): PosVisitGuest => ({
  needed: 9,
  done,
  leader: null,
  gifts: [],
  marks: [],
})

const authFetch = vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>()

const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
  <QueryClientProvider client={new QueryClient()}>
    <AuthContext.Provider
      value={
        {
          session: {
            subject: { tenantId: 'spa', staffId: 'nok', displayName: 'Nok', role: 'CASHIER' },
          },
          authFetch,
        } as unknown as AuthContextValue
      }
    >
      <LanguageProvider>{children}</LanguageProvider>
    </AuthContext.Provider>
  </QueryClientProvider>
)

beforeEach(() => {
  authFetch.mockReset()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  forgetWaitingForTests()
})

describe('Карточка посещений на кассе', () => {
  it('связь пропала — касса помнит, что здесь отмечают услуги, а не считают чек', async () => {
    authFetch.mockResolvedValueOnce(CARD)
    const first = renderHook(() => useVisitCard(), { wrapper })
    await waitFor(() => {
      expect(first.result.current.data).toEqual(CARD)
    })
    first.unmount()

    authFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(renderHook(() => useVisitCard(), { wrapper }).result.current.data).toEqual(CARD)
  })

  it('сервер адреса не знает — карточки нет, повторов нет', async () => {
    authFetch.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'нет'))
    const { result } = renderHook(() => useVisitCard(), { wrapper })
    await waitFor(() => {
      expect(result.current.unknown).toBeNull()
    })
    expect(authFetch.mock.calls.filter(([path]) => path === '/pos/visit-card')).toHaveLength(1)
    expect(result.current.data).toBeUndefined()
  })

  it('ответ, запрошенный до отметки, свежий счёт не затирает', async () => {
    let late: (value: PosVisitGuest) => void = () => undefined
    authFetch.mockResolvedValueOnce(guest(2))
    const { result } = renderHook(
      () => ({ card: useVisitGuest('anna'), mark: useVisitMark('anna', 'Анна') }),
      { wrapper },
    )
    await waitFor(() => {
      expect(result.current.card.data?.done).toBe(2)
    })

    authFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve
      }),
    )
    void result.current.card.refetch()
    authFetch.mockResolvedValueOnce({ guest: guest(3), gift: null, replayed: false })
    await act(() =>
      result.current.mark.mutateAsync({
        serviceId: SERVICE,
        optionKey: '60',
        item: { name, minutes: 60, label: null },
      }),
    )
    await act(async () => {
      late(guest(2))
      // Экран перерисовывается отдельной задачей: даём позднему ответу дойти до него.
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(result.current.card.data?.done).toBe(3)
  })

  it('ответ потерялся — вторая попытка идёт с тем же ключом, следующая отметка — с новым', async () => {
    const keys: string[] = []
    let lost = true
    authFetch.mockImplementation((path, init) => {
      if (init?.method !== 'POST') {
        return Promise.resolve(guest(0))
      }
      expect(path).toBe('/pos/visit-card/marks')
      keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '')
      if (lost) {
        lost = false
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return Promise.resolve({ guest: guest(keys.length - 1), gift: null, replayed: false })
    })
    render(<VisitPanel membershipId="anna" guestName="Анна" data={CARD} />, { wrapper })

    const press = async (): Promise<void> => {
      const go = await waitFor(() => {
        const button = document.querySelector<HTMLButtonElement>('.visit-go')
        expect(button?.disabled).toBe(false)
        return button!
      })
      fireEvent.click(go)
    }
    const pick = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole('button', { name: /^(Тайский|Thai) \S+, 60/ }))
    }

    await pick()
    await press()
    // На месте услуг — ждущая отметка: второй раз отметить негде, можно только дослать её.
    const note = await screen.findByRole('alert')
    expect(document.querySelector('.visit-go')).toBeNull()
    fireEvent.click(note.querySelector('button')!)
    await waitFor(() => {
      expect(keys).toHaveLength(2)
    })
    await waitFor(() => {
      expect(document.querySelector<HTMLButtonElement>('.visit-go')?.disabled).toBe(true)
    })
    await pick()
    await press()
    await waitFor(() => {
      expect(keys).toHaveLength(3)
    })
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })
})
