import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  SURVEY_BUTTONS,
  SURVEY_WORDS,
  type GuestSurvey,
  type SurveyAnswerInput,
} from '@positive/contracts'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZodType } from 'zod'

import { ApiError } from '../../../shared/api/api-client'
import { I18nContext } from '../../../shared/i18n/i18n-context'
import { SessionContext, type SessionContextValue } from '../../../shared/session/session-context'
import { rememberLinkedSurvey } from '../../../shared/survey/linked-survey'
import { SurveyCard } from './survey-card'

/** Опрос на карте гостя: что он видит и что уходит на сервер. */

const VENUE = '33333333-3333-4333-8333-333333333333'
const ID = '55555555-5555-4555-8555-555555555555'
const labels = SURVEY_BUTTONS.ru

const lunch: GuestSurvey = {
  id: ID,
  tenantId: VENUE,
  venue: 'Kefir',
  locale: 'ru',
  outcome: 'NEXT',
  total: 2,
  question: {
    position: 0,
    kind: 'MULTI',
    text: 'Что понравилось?',
    options: [
      { id: 1, text: 'Борщ' },
      { id: 2, text: 'Компот' },
    ],
    allowOwn: true,
  },
  gift: { kind: 'POINTS', amount: 5_000 },
  giftState: 'PROMISED',
  giftLimit: 10,
  canGoOn: false,
}
const rating: GuestSurvey = {
  ...lunch,
  question: { position: 1, kind: 'RATING', text: 'Оцените', options: [], allowOwn: false },
}
const done: GuestSurvey = { ...lunch, outcome: 'DONE', question: null, giftState: 'GIVEN' }

interface Server {
  items: GuestSurvey[]
  one?: () => GuestSurvey
  answer?: (input: SurveyAnswerInput) => GuestSurvey
}

const open = (server: Server) => {
  const writes: Array<{ path: string; body: unknown }> = []
  const answer = <T,>(schema: ZodType<T>, value: unknown): Promise<T> =>
    Promise.resolve(schema.parse(value))
  const authGet: SessionContextValue['authGet'] = async (path, schema) => {
    if (path.startsWith('/guest/surveys?')) return answer(schema, { items: server.items })
    if (path.startsWith('/guest/surveys/')) return answer(schema, server.one?.() ?? lunch)
    return new Promise(() => undefined)
  }
  const write: SessionContextValue['authPost'] = async (path, body, schema) => {
    writes.push({ path: path.replace(/\?.*/, ''), body })
    if (path.includes('/answer')) {
      return answer(schema, server.answer?.(body as SurveyAnswerInput))
    }
    return answer(
      schema,
      path.endsWith('/settings')
        ? body
        : { ...lunch, outcome: 'DECLINED', question: null, gift: null, giftState: 'NONE' },
    )
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nContext.Provider value={{ locale: 'ru', setLocale: () => undefined }}>
        <SessionContext.Provider
          value={
            {
              session: { accessToken: 'a', guest: { id: 'g' } },
              authGet,
              authPost: write,
              authPut: write,
            } as unknown as SessionContextValue
          }
        >
          <MemoryRouter>
            <SurveyCard tenantId={VENUE} />
          </MemoryRouter>
        </SessionContext.Provider>
      </I18nContext.Provider>
    </QueryClientProvider>,
  )
  return writes
}

const press = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

describe('Опрос на карте', () => {
  it('несколько вариантов и свой ответ, потом оценка — и «баллы у вас»', async () => {
    const server: Server = {
      items: [lunch],
      answer: (input) => {
        if (input.position === 0) return rating
        server.items = []
        return done
      },
    }
    const writes = open(server)

    await press('Ответить и получить 50 баллов')
    const next = await screen.findByRole('button', { name: labels.next })
    expect(next).toBeDisabled()
    await press('Борщ')
    await press(labels.own)
    // «Свой ответ» выбран, слов ещё нет.
    expect(next).toBeDisabled()
    fireEvent.change(screen.getByLabelText(labels.own, { selector: 'textarea' }), {
      target: { value: ' Вид на море ' },
    })
    fireEvent.click(next)

    await press('5')
    await press(labels.done)

    expect(await screen.findByText('Вам 50 баллов в Kefir. Они уже на карте.')).toBeVisible()
    expect(writes.map((write) => write.body)).toEqual([
      { position: 0, optionIds: [1], text: 'Вид на море' },
      { position: 1, rating: 5 },
    ])
    await waitFor(() => {
      expect(screen.queryByText('Что понравилось?')).toBeNull()
    })
  })

  it('длинный вопрос открывается с начала: кнопка внизу лист не прокручивает', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    open({ items: [lunch] })
    await press('Ответить и получить 50 баллов')
    await screen.findByRole('dialog')
    expect(focus.mock.calls[0]).toEqual([{ preventScroll: true }])
  })

  it('ответили в Telegram, пока карточка была на экране, — виден следующий вопрос', async () => {
    open({ items: [lunch], one: () => rating })
    await press('Ответить и получить 50 баллов')
    expect(await screen.findByText('Вопрос 2 из 2')).toBeVisible()
  })

  it('подарки кончились — сначала говорим об этом, отвечает только согласившийся', async () => {
    const over: GuestSurvey = {
      ...lunch,
      outcome: 'GIFTS_OVER',
      gift: null,
      giftState: 'NONE',
      canGoOn: true,
    }
    const writes = open({ items: [over], one: () => over, answer: () => rating })

    await press(labels.goOn)
    expect(await screen.findByText(/получили первые 10 гостей/)).toBeVisible()
    const [, inSheet] = await screen.findAllByRole('button', { name: labels.goOn })
    fireEvent.click(inSheet!)
    await press('Компот')
    await press(labels.next)

    await screen.findByText('Вопрос 2 из 2')
    expect(writes[0]?.body).toEqual({ position: 0, optionIds: [2], withoutGift: true })
  })

  it('крестик ничего не решает сам; «больше не присылать» можно вернуть', async () => {
    const server: Server = { items: [lunch] }
    const writes = open(server)

    await press(labels.decline)
    expect(writes).toEqual([])
    server.items = []
    await press(labels.mute)
    expect(await screen.findByText(SURVEY_WORDS.ru.muted)).toBeVisible()
    await press(labels.unmute)
    expect(await screen.findByText(SURVEY_WORDS.ru.unmuted)).toBeVisible()

    expect(writes).toEqual([
      { path: '/guest/surveys/settings', body: { surveys: false } },
      { path: `/guest/surveys/${ID}/decline`, body: {} },
      { path: '/guest/surveys/settings', body: { surveys: true } },
    ])
  })

  it('уведомление открывает сам опрос; чужой или удалённый — «закончился»', async () => {
    rememberLinkedSurvey(new URLSearchParams({ survey: ID }))
    open({ items: [], one: () => rating })
    expect(await screen.findByText('Оцените')).toBeVisible()

    cleanup()
    rememberLinkedSurvey(new URLSearchParams({ survey: ID }))
    open({
      items: [],
      one: () => {
        throw new ApiError(404, 'NOT_FOUND', 'нет')
      },
    })
    expect(await screen.findByText(SURVEY_WORDS.ru.closed, {}, { timeout: 3_000 })).toBeVisible()
  })
})
