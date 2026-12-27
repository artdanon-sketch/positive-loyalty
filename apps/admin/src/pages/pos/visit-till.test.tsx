import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { PosVisitCard, PosVisitGuest } from '@positive/contracts'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../shared/api/http'
import { AuthContext } from '../../shared/auth/auth-context'
import type { AuthContextValue } from '../../shared/auth/auth-context'
import { LanguageProvider } from '../../shared/i18n'
import { PosPage } from './Page'
import { forgetWaitingForTests } from './visit-queue'

/**
 * Касса заведения без баллов глазами мастера: одно нажатие — один штамп, что бы ни
 * случилось со связью. Сервер здесь ненастоящий, но повтор по ключу считает как настоящий.
 */

const SERVICE = '00000000-0000-4000-8000-0000000000c1'
const text = (ru: string) => ({ ru, en: ru, th: ru })
const CARD: PosVisitCard = {
  card: { isActive: true, needed: 9, countBy: 'OPTION', withPoints: false },
  services: [
    {
      id: SERVICE,
      section: text('Тайский'),
      name: text('Тайский массаж'),
      options: [{ key: '60', minutes: 60, label: null, price: 30_000 }],
      counts: true,
      isActive: true,
      sortOrder: 0,
    },
  ],
  notCounted: [text('Скраб для тела'), text('Маникюр')],
}
const ANNA = {
  guestId: 'g-anna',
  membershipId: 'anna',
  displayName: 'Анна',
  isNew: false,
  mode: 'RESIDENT',
  points: 0,
  visitsTotal: 5,
  avgCheck: null,
  isControlGroup: false,
  tier: null,
  tags: [],
}

/** Что случится со следующими нажатиями: дошло ли и вернулся ли ответ. */
type Fate = 'ok' | 'answer-lost' | 'not-sent' | 'server-502' | 'refused'

let fate: Fate[]
let marks: Map<string, string>
let keys: string[]
let online: boolean
let hold: Promise<void> | null
let card: () => Promise<PosVisitCard>
let staffId: string

const guest = (): PosVisitGuest => ({
  needed: 9,
  done: 5 + marks.size,
  leader: null,
  gifts: [],
  marks: [],
})
const lost = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch'))

const authFetch = async (path: string, init?: RequestInit): Promise<unknown> => {
  if (!online) return lost()
  if (path === '/pos/visit-card') return card()
  if (path.startsWith('/pos/guest?')) return ANNA
  if (path.startsWith('/pos/visit-card/guests/')) return guest()
  if (path === '/pos/config') return { tags: [], posCounts: false, inviteEnabled: false }
  if (path === '/pos/visit-card/marks') {
    const key = new Headers(init?.headers).get('Idempotency-Key') ?? ''
    const what = fate.shift() ?? 'ok'
    keys.push(key)
    await hold
    if (what === 'not-sent') return lost()
    if (what === 'refused') throw new ApiError(404, 'NOT_FOUND', 'Такой услуги в карточке нет')
    marks.set(key, staffId)
    if (what === 'answer-lost') return lost()
    if (what === 'server-502') throw new ApiError(502, 'UNKNOWN', 'bad gateway')
    return { guest: guest(), gift: null, replayed: false }
  }
  return []
}

const open = () => {
  const tree = (
    <QueryClientProvider
      client={
        // Как в программе: ответ полминуты считается свежим.
        new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } })
      }
    >
      <AuthContext.Provider
        value={
          {
            session: {
              subject: { tenantId: 'spa', staffId, displayName: staffId, role: 'CASHIER' },
            },
            authFetch,
          } as unknown as AuthContextValue
        }
      >
        <LanguageProvider>
          <PosPage />
        </LanguageProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  )
  return render(tree as ReactElement)
}

const find = async (): Promise<void> => {
  fireEvent.change(document.querySelector('.till-input')!, { target: { value: '482173' } })
  fireEvent.submit(document.querySelector('form.till-grid__main')!)
  await screen.findByText('Анна', { selector: '.till-card__name' })
}
const pick = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name: /^Тайский массаж, 60/ }))
}
const go = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.visit-go')!
const back = async (): Promise<void> => {
  fireEvent.click(document.querySelector('.till-back')!)
  await waitFor(() => {
    expect(document.querySelector('.till-input')).not.toBeNull()
  })
}
const counted = async (words: string): Promise<void> => {
  await waitFor(() => {
    expect(document.querySelector('#visit-progress b')?.textContent).toBe(words)
  })
}

beforeEach(() => {
  fate = []
  marks = new Map()
  keys = []
  online = true
  hold = null
  staffId = 'nok'
  card = () => Promise.resolve(CARD)
  window.localStorage.clear()
  window.localStorage.setItem('positive.admin.locale', 'ru')
  forgetWaitingForTests()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Касса без баллов: штамп', () => {
  it('ни суммы чека, ни баллов, а скраб и маникюр названы словами', async () => {
    open()
    await find()
    await counted('5 из 9')
    expect(document.querySelector('.till-sum')).toBeNull()
    expect(document.body.textContent).not.toMatch(/балл|Начислить|Списать|Сумма/i)
    expect(document.body.textContent).toMatch(/Скраб для тела, Маникюр/)
  })

  it('правила заведения ещё не пришли — сумму чека не спрашиваем', async () => {
    let come: (value: PosVisitCard) => void = () => undefined
    card = () =>
      new Promise((resolve) => {
        come = resolve
      })
    open()
    fireEvent.change(document.querySelector('.till-input')!, { target: { value: '482173' } })
    fireEvent.submit(document.querySelector('form.till-grid__main')!)
    await waitFor(() => {
      expect(document.querySelector('.till-input')).toBeNull()
    })
    expect(document.querySelector('.till-sum')).toBeNull()
    act(() => {
      come(CARD)
    })
    await counted('5 из 9')
  })

  it('двойное нажатие при медленной сети — один штамп; второй массаж потом поставить можно', async () => {
    let release: () => void = () => undefined
    hold = new Promise((resolve) => {
      release = resolve
    })
    open()
    await find()
    await pick()
    const button = go()
    act(() => {
      button.click()
      button.click()
    })
    fireEvent.click(button)
    release()
    await counted('6 из 9')
    expect(marks.size).toBe(1)

    await pick()
    fireEvent.click(go())
    await counted('7 из 9')
    expect(marks.size).toBe(2)
  })

  it.each<Fate>(['answer-lost', 'server-502'])(
    'штамп дошёл, а ответ нет (%s): вышел, нашёл гостя снова, нажал ещё — штамп один',
    async (what) => {
      fate = [what]
      open()
      await find()
      await pick()
      fireEvent.click(go())
      await screen.findByText(/сохранена на этом устройстве/i)
      await back()
      await find()
      // Дослали сами или нажал мастер — ключ тот же.
      await counted('6 из 9')
      expect(marks.size).toBe(1)
      expect(new Set(keys).size).toBe(1)
    },
  )

  it('связь пропала до отправки: видно, что штамп ждёт; вернулась — ушёл сам, один', async () => {
    open()
    await find()
    await pick()
    online = false
    fireEvent.click(go())
    await screen.findByText(/сохранена на этом устройстве/i)
    expect(marks.size).toBe(0)

    online = true
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await counted('6 из 9')
    expect(marks.size).toBe(1)
    expect(screen.queryByText(/сохранена на этом устройстве/i)).toBeNull()

    // Новое нажатие убирает прошлую весть: рядом с ним она читалась бы как ответ.
    expect(screen.queryByText(/Отметка поставлена/)).not.toBeNull()
    await pick()
    fireEvent.click(go())
    await counted('7 из 9')
    expect(screen.queryByText(/Отметка поставлена/)).toBeNull()
  })

  it('программу закрыли без связи — после запуска штамп уходит, и мастеру об этом сказано', async () => {
    fate = ['not-sent']
    const first = open()
    await find()
    await pick()
    fireEvent.click(go())
    await screen.findByText(/сохранена на этом устройстве/i)
    first.unmount()
    forgetWaitingForTests()

    open()
    await screen.findByText(/Отметка поставлена/)
    expect(marks.size).toBe(1)
  })

  it('сменился мастер: чужой штамп сам под его именем не уходит', async () => {
    fate = ['not-sent']
    const first = open()
    await find()
    await pick()
    fireEvent.click(go())
    await screen.findByText(/сохранена на этом устройстве/i)
    first.unmount()

    staffId = 'mali'
    open()
    await screen.findByText(/nok/)
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(marks.size).toBe(0)
  })

  it('сервер отказал — в очередь не кладём, причину показываем', async () => {
    fate = ['refused']
    open()
    await find()
    await pick()
    fireEvent.click(go())
    await screen.findByText('Такой услуги в карточке нет')
    expect(screen.queryByText(/сохранена на этом устройстве/i)).toBeNull()
    expect(marks.size).toBe(0)
  })

  it('без связи гостя не найти: касса говорит, что отметки нет, и не просит сумму чека', async () => {
    open()
    await waitFor(() => {
      expect(window.localStorage.getItem('positive.pos.visit-card')).not.toBeNull()
    })
    online = false
    fireEvent.change(document.querySelector('.till-input')!, { target: { value: '0812345678' } })
    fireEvent.submit(document.querySelector('form.till-grid__main')!)
    await screen.findByText(/Отметка не поставлена/)
    expect(document.querySelector('.till-sum')).toBeNull()
    expect(document.body.textContent).not.toMatch(/чек/i)
  })
})
