import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AdminSurvey, CreateSurveyInput, UpdateSurveyInput } from '@positive/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../app/App'
import { t } from '../../shared/i18n'
import { setNetworkView } from '../../shared/network/use-network'

/** Опросы на экране: кому видна вкладка, кто запускает и что уходит на сервер. */

const KEFIR = '00000000-0000-4000-8000-0000000000a1'
const IZBA = '00000000-0000-4000-8000-0000000000b2'
const SURVEY = '00000000-0000-4000-8000-0000000000e5'

type Role = 'OWNER' | 'MANAGER'
type Route = (body: unknown) => { readonly status?: number; readonly body: unknown }

const tokens = (role: Role) => ({
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresIn: 28_800,
  subject: {
    staffId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Сотрудник',
    role,
    tenantId: KEFIR,
  },
})

const VENUES = [
  { tenantId: KEFIR, brandName: 'Kefir', certificates: [] },
  { tenantId: IZBA, brandName: 'Izba', certificates: [] },
]

const saved = (input: CreateSurveyInput, patch: Partial<AdminSurvey> = {}): AdminSurvey => ({
  ...input,
  id: SURVEY,
  status: 'DRAFT',
  version: 1,
  venues: input.venueIds.map((tenantId) => ({
    tenantId,
    brandName: tenantId === KEFIR ? 'Kefir' : 'Izba',
  })),
  giftTitle: null,
  maxCost: null,
  createdAt: '2026-12-26T10:00:00.000Z',
  launchedAt: null,
  closedAt: null,
  counts: { willReceive: 0, sent: 0, started: 0, finished: 0, giftsIssued: 0, giftsPending: 0 },
  can: { edit: true, launch: true, stop: false, copy: true },
  ...patch,
})

const INPUT: CreateSurveyInput = {
  title: 'Как вам обед',
  sourceLocale: 'ru',
  questions: [{ kind: 'RATING', allowOwn: false, texts: { ru: 'Как?' }, options: [] }],
  venueIds: [IZBA],
  audience: {},
  sendMode: 'NOW',
  startsAt: null,
  endsAt: '2027-01-02T15:00:00.000Z',
  gift: null,
  giftsOver: 'KEEP_ASKING',
}

const PREVIEW = { found: 9, willReceive: 5, tired: 1, unreachable: 3, optedOut: 0, control: 0 }

const open = (path: string, role: Role, routes: Record<string, Route>) => {
  const calls: Array<{ readonly route: string; readonly body: unknown }> = []
  const known: Record<string, Route> = {
    'POST /auth/refresh': () => ({ body: tokens(role) }),
    'GET /auth/staff/venues': () => ({ body: VENUES }),
    'GET /admin/surveys/options': () => ({
      body: { venues: role === 'OWNER' ? VENUES : [VENUES[0]], canLaunch: role === 'OWNER' },
    }),
    'POST /admin/surveys/preview': () => ({ body: PREVIEW }),
    ...routes,
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      const route = `${init?.method ?? 'GET'} ${url.replace(/^https?:\/\/[^/]+\/v1/, '')}`
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      calls.push({ route, body })
      const answer = known[route]?.(body) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'нет' } },
      }
      return Promise.resolve(
        new Response(JSON.stringify(answer.body), {
          status: answer.status ?? 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }),
  )
  window.localStorage.setItem('positive.admin.refresh', 'старый')
  window.history.replaceState(null, '', path)
  render(<App />)
  return calls
}

const press = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name }))
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setNetworkView('all')
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Опросы', () => {
  it('раздел закрыт на сервере — вкладки нет, ссылка ведёт к отзывам', async () => {
    const calls = open('/reviews?tab=surveys', 'OWNER', {})

    await waitFor(() => {
      expect(calls.some((call) => call.route === 'GET /admin/surveys')).toBe(true)
    })
    expect(
      await screen.findByRole('tab', { name: t('communication.tab.reviews'), selected: true }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: t('communication.tab.surveys') })).toBeNull()
  })

  it('одно заведение показывает только опросы с его участием', async () => {
    const routes = { 'GET /admin/surveys': () => ({ body: { items: [saved(INPUT)] } }) }
    open('/reviews?tab=surveys', 'OWNER', routes)
    expect(await screen.findByText('Как вам обед', { selector: '.survey-row b' })).toBeVisible()

    cleanup()
    setNetworkView('one')
    open('/reviews?tab=surveys', 'OWNER', routes)
    expect(await screen.findByText(t('surveys.empty.title'))).toBeVisible()
  })

  it('владелец: заготовка → запуск; отказ запуска не заводит второй опрос', async () => {
    let launches = 0
    const calls = open('/reviews/surveys/new?template=lunch', 'OWNER', {
      'POST /admin/surveys': (body) => ({ body: saved(body as CreateSurveyInput) }),
      [`PUT /admin/surveys/${SURVEY}`]: (body) => {
        const { version, ...input } = body as UpdateSurveyInput
        return { body: saved(input, { version: version + 1 }) }
      },
      [`POST /admin/surveys/${SURVEY}/launch`]: () => {
        launches += 1
        return launches === 1
          ? { status: 400, body: { error: { code: 'SURVEY_NOBODY', message: 'Никого нет' } } }
          : {
              body: saved(INPUT, {
                status: 'RUNNING',
                version: 2,
                can: { edit: false, launch: false, stop: true, copy: true },
              }),
            }
      },
    })

    await press(t('surveys.next'))
    await press(t('surveys.next'))
    await press(t('surveys.gift.POINTS'))
    expect(screen.getByText('5 000 ฿', { exact: false })).toBeInTheDocument()
    await press(t('surveys.next'))
    await press(t('surveys.launch'))
    expect(await screen.findByText('Никого нет')).toBeInTheDocument()

    await press(t('surveys.launch'))
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/reviews/surveys/${SURVEY}`)
    })

    const writes = calls.filter((call) => /^(POST|PUT) \/admin\/surveys(\/0|$)/.test(call.route))
    expect(writes.map((call) => call.route)).toEqual([
      'POST /admin/surveys',
      `POST /admin/surveys/${SURVEY}/launch`,
      `PUT /admin/surveys/${SURVEY}`,
      `POST /admin/surveys/${SURVEY}/launch`,
    ])
    expect(writes[0]?.body).toMatchObject({
      venueIds: [KEFIR, IZBA],
      gift: { kind: 'POINTS', amount: 5_000, limit: 100 },
    })
    expect(writes[3]?.body).toEqual({ version: 2 })
  })

  it('копию поправили и сохранили — повторно открытая форма с правкой', async () => {
    const source = '00000000-0000-4000-8000-0000000000e4'
    let copy = saved(INPUT)
    const stopped = saved(INPUT, {
      id: source,
      status: 'STOPPED',
      can: { edit: false, launch: false, stop: false, copy: true },
    })
    open(`/reviews/surveys/${source}`, 'OWNER', {
      'GET /admin/surveys': () => ({ body: { items: [copy] } }),
      [`GET /admin/surveys/${source}`]: () => ({ body: stopped }),
      [`POST /admin/surveys/${source}/copy`]: () => ({ body: copy }),
      [`GET /admin/surveys/${SURVEY}`]: () => ({ body: copy }),
      [`PUT /admin/surveys/${SURVEY}`]: (body) => {
        const { version, ...input } = body as UpdateSurveyInput
        copy = saved(input, { version: version + 1 })
        return { body: copy }
      },
    })

    await press(t('surveys.results.copy'))
    fireEvent.change(await screen.findByLabelText(t('surveys.title')), {
      target: { value: 'Новое имя' },
    })
    await press(t('surveys.saveDraft'))
    fireEvent.click(await screen.findByText('Новое имя', { selector: '.survey-row b' }))

    expect(await screen.findByLabelText(t('surveys.title'))).toHaveValue('Новое имя')
  })

  it('менеджер готовит черновик, но запустить не может', async () => {
    const calls = open('/reviews/surveys/new?template=menu', 'MANAGER', {
      'POST /admin/surveys': (body) => ({ body: saved(body as CreateSurveyInput) }),
    })

    await press(t('surveys.next'))
    await press(t('surveys.next'))
    await press(t('surveys.next'))
    expect(await screen.findByText(t('surveys.check.ownerOnly'))).toBeVisible()
    expect(screen.queryByRole('button', { name: t('surveys.launch') })).toBeNull()

    await press(t('surveys.saveDraft'))
    await waitFor(() => {
      expect(window.location.search).toBe('?tab=surveys')
    })
    expect(calls.some((call) => call.route.endsWith('/launch'))).toBe(false)
  })

  it('менеджер отправляет опрос себе на пробу: сначала сохраняем то, что на экране', async () => {
    const url = 'https://t.me/bot?start=abc'
    const calls = open('/reviews/surveys/new?template=menu', 'MANAGER', {
      'POST /admin/surveys': (body) => ({ body: saved(body as CreateSurveyInput) }),
      [`POST /admin/surveys/${SURVEY}/test`]: () => ({
        body: { url, expiresAt: '2026-12-26T12:00:00.000Z' },
      }),
    })

    await press(t('surveys.next'))
    await press(t('surveys.next'))
    await press(t('surveys.next'))
    await press(t('surveys.test'))

    expect(await screen.findByRole('link', { name: t('surveys.test.open') })).toHaveAttribute(
      'href',
      url,
    )
    const routes = calls.map((call) => call.route)
    expect(routes.indexOf('POST /admin/surveys')).toBeLessThan(
      routes.indexOf(`POST /admin/surveys/${SURVEY}/test`),
    )
  })

  it('владелец продлевает идущий опрос', async () => {
    const running = saved(INPUT, {
      status: 'RUNNING',
      can: { edit: false, launch: false, stop: true, copy: true },
    })
    const calls = open(`/reviews/surveys/${SURVEY}`, 'OWNER', {
      [`GET /admin/surveys/${SURVEY}`]: () => ({ body: running }),
      [`GET /admin/surveys/${SURVEY}/results`]: () => ({ body: { questions: [] } }),
      [`POST /admin/surveys/${SURVEY}/extend`]: () => ({ body: running }),
    })

    await press(t('surveys.extend'))
    fireEvent.change(await screen.findByLabelText(t('surveys.endsAt')), {
      target: { value: '2027-01-09T22:00' },
    })
    await press(t('surveys.extend.confirm'))

    await waitFor(() => {
      expect(calls.find((call) => call.route.endsWith('/extend'))?.body).toEqual({
        endsAt: new Date('2027-01-09T22:00').toISOString(),
      })
    })
  })

  it('пустой вопрос не пускает дальше и говорит, что исправить', async () => {
    open('/reviews/surveys/new', 'OWNER', {})
    await press(t('surveys.next'))

    expect(await screen.findByText(t('surveys.problem.TITLE'))).toBeVisible()
    expect(screen.getByText('Вопрос 1: напишите сам вопрос')).toBeVisible()
    expect(screen.queryByText(t('surveys.who'))).toBeNull()
  })
})
