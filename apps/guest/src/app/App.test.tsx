import { cleanup, act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { dictionaries } from '../shared/i18n/dictionaries'
import type { TranslationKey } from '../shared/i18n/dictionaries'
import { App } from './App'

/**
 * Номер установленной сборки: в jsdom это всегда веб (null). Тесты плашки
 * обновления ставят номер сами — как будто карта открыта в приложении Android.
 */
const build = vi.hoisted(() => ({ installed: null as number | null }))

vi.mock('../shared/update/app-update', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared/update/app-update')>()),
  installedBuild: () => build.installed,
}))

/**
 * Гостевое приложение: вход по коду → карта с кошельком и QR.
 *
 * Сервер подменяется на уровне fetch: компонентные тесты проверяют экран,
 * а контракт API исчерпывающе проверяют интеграционные тесты API.
 */

const t = (key: keyof typeof dictionaries.ru): string => dictionaries.ru[key]

const OTP_RESPONSE = {
  requestId: '11111111-1111-4111-8111-111111111111',
  expiresIn: 300,
  resendAfter: 60,
  devCode: '123456',
}

const AUTH_RESPONSE = {
  accessToken: 'guest-access-token',
  refreshToken: 'guest-refresh-token',
  expiresIn: 900,
  guest: {
    id: '22222222-2222-4222-8222-222222222222',
    displayName: null,
    mode: 'TOURIST',
    locale: 'ru',
  },
  isNew: true,
}

// Два заведения с РАЗНЫМИ суммами: итог кошелька не должен совпадать
// ни с одной строкой, иначе поиск по тексту находит несколько элементов
// и тест падает на собственных данных, а не на коде.
const WALLET_RESPONSE = {
  totalPoints: 42_500,
  memberships: [
    {
      tenantId: '33333333-3333-4333-8333-333333333333',
      brandName: 'Kata Beach Kitchen',
      points: 30_175,
      visitsTotal: 4,
      lastVisitAt: '2026-08-26T10:00:00.000Z',
      isControlGroup: false,
      tier: { name: 'Свой' },
      nextTier: { name: 'Золото', spentLeft: 250_000, visitsLeft: 3 },
      inviteReward: 5_000,
    },
    {
      tenantId: '44444444-4444-4444-8444-444444444444',
      brandName: 'Sabai Thai Massage',
      points: 12_325,
      visitsTotal: 0,
      lastVisitAt: null,
      isControlGroup: true,
      tier: null,
      nextTier: null,
      // Группа сравнения: за её друзей баллов не будет — и кнопки «Пригласить» нет.
      inviteReward: null,
    },
  ],
  vouchers: [
    {
      grantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      offerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      tenantId: '33333333-3333-4333-8333-333333333333',
      venue: 'Kata Beach Kitchen',
      title: 'Ролл Филадельфия в подарок',
      code: 'KATA-200-9K2P',
      expiresAt: '2026-09-20T23:59:59.000Z',
      expiresInDays: 9,
      howTo: ['Закажите на 800 ฿ или больше', 'Покажите код кассиру'],
    },
    {
      grantId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      offerId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      tenantId: '44444444-4444-4444-8444-444444444444',
      venue: 'Sabai Thai Massage',
      title: null,
      code: 'SABAI-1DAY',
      expiresAt: '2026-09-12T23:59:59.000Z',
      expiresInDays: 0,
      howTo: [],
    },
  ],
}

/** Кошелёк без подарков — обычное состояние: партнёрств у заведения может не быть. */
const WALLET_WITHOUT_VOUCHERS = { ...WALLET_RESPONSE, vouchers: [] }

const HEALTH_WITH_PHONE = {
  status: 'ok',
  service: 'api',
  version: '0.0.0',
  uptimeSeconds: 1,
  timestamp: '2026-12-15T07:00:00.000Z',
  logins: { google: false, telegram: false, phone: true },
}

const QR_RESPONSE = { token: 'guest-qr-token', expiresIn: 300 }

/** Профиль: день рождения уже указан — вопроса на карте нет, остальные тесты его не видят. */
const ME_RESPONSE = {
  ...AUTH_RESPONSE.guest,
  phoneMasked: '+66 •• •• 5678',
  birthday: '1990-09-17',
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

const pathOf = (input: RequestInfo | URL): string => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return url.replace(/^https?:\/\/[^/]+/, '')
}

const stubApi = (
  overrides: Record<string, (init?: RequestInit) => Response | Promise<Response>> = {},
): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const path = pathOf(input)

      for (const [prefix, respond] of Object.entries(overrides)) {
        if (path.startsWith(prefix)) {
          return Promise.resolve(respond(init))
        }
      }

      // Сервер стенда: код приходит в ответе, вход по телефону включён.
      if (path === '/health') return Promise.resolve(json(HEALTH_WITH_PHONE))
      if (path.startsWith('/v1/auth/otp/request')) return Promise.resolve(json(OTP_RESPONSE))
      if (path.startsWith('/v1/auth/otp/verify')) return Promise.resolve(json(AUTH_RESPONSE))
      if (path.startsWith('/v1/guest/wallet')) return Promise.resolve(json(WALLET_RESPONSE))
      if (path.startsWith('/v1/guest/me')) return Promise.resolve(json(ME_RESPONSE))
      if (path.startsWith('/v1/guest/news')) {
        return Promise.resolve(json({ items: [] }))
      }
      if (path.startsWith('/v1/guest/dialogs')) {
        return Promise.resolve(json({ items: [] }))
      }
      if (path.startsWith('/v1/guest/messages')) {
        return Promise.resolve(json({ items: [] }))
      }
      if (path.startsWith('/v1/guest/reviews')) {
        return Promise.resolve(json({ pending: [], items: [] }))
      }
      if (path.startsWith('/v1/guest/qr-token')) return Promise.resolve(json(QR_RESPONSE))
      if (path.startsWith('/v1/guest/card-code')) {
        return Promise.resolve(json({ code: '482173', expiresIn: 300 }))
      }

      return Promise.resolve(
        json({ error: { code: 'NOT_FOUND', message: `нет обработчика для ${path}` } }, 404),
      )
    }),
  )
}

const signIn = async (): Promise<void> => {
  // Есть бот — главная кнопка ведёт в Telegram, а телефон лежит под «Нет Telegram?».
  await waitFor(() => {
    expect(
      screen.queryByRole('button', { name: t('gate.noTelegram') }) ??
        screen.queryByLabelText(t('signin.phone')),
    ).not.toBeNull()
  })
  const aside = screen.queryByRole('button', { name: t('gate.noTelegram') })
  if (aside !== null) {
    fireEvent.click(aside)
  }
  fireEvent.change(await screen.findByLabelText(t('signin.phone')), {
    target: { value: '+66812345678' },
  })
  fireEvent.click(screen.getByRole('button', { name: t('signin.getCode') }))

  fireEvent.change(await screen.findByLabelText(t('signin.code')), {
    target: { value: OTP_RESPONSE.devCode },
  })
  fireEvent.click(screen.getByRole('button', { name: t('signin.submit') }))
}

/** Карта открылась: кнопка «Показать код на кассе» есть при любом кошельке. */
const findCard = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(t('code.open')) })

/** Открыть лист «код для кассы» и дождаться QR. */
const openCode = async (): Promise<ReturnType<typeof within>> => {
  fireEvent.click(await findCard())
  const sheet = within(await screen.findByRole('dialog', { name: t('code.title') }))
  await sheet.findByRole('img', { name: t('card.qr.alt') })
  return sheet
}

/** Лист, где код ещё закрыт: ждём не QR, а вопрос. */
const openQuestion = async (): Promise<ReturnType<typeof within>> => {
  fireEvent.click(await findCard())
  const sheet = within(await screen.findByRole('dialog', { name: t('code.title') }))
  await sheet.findByText(t('choice.first'))
  return sheet
}

/** Вкладка нижнего меню (с 16.12.2026 приложение — пять экранов, а не одна лента). */
const goTab = async (label: TranslationKey): Promise<void> => {
  const nav = within(await screen.findByRole('navigation', { name: t('nav.title') }))
  fireEvent.click(nav.getByRole('link', { name: t(label) }))
}

/** Строка меню «Профиля»: сообщения, подарки, история… */
const openFromProfile = async (label: TranslationKey): Promise<void> => {
  await goTab('nav.profile')
  const menu = within(await screen.findByRole('navigation', { name: t('profile.menu') }))
  fireEvent.click(menu.getAllByRole('link', { name: new RegExp(t(label)) })[0] as HTMLElement)
}

/** Колокольчик главной — экран «Уведомления»: новости, ответы, подарки. */
const openNotifications = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole('link', { name: new RegExp(t('notifications.title')) }))
  await screen.findByRole('heading', { name: t('notifications.title') })
}

beforeEach(() => {
  build.installed = null
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Гостевое приложение', () => {
  it('без сессии показывает экран входа', async () => {
    stubApi()
    render(<App />)

    expect(
      await screen.findByRole('heading', { level: 1, name: t('signin.title') }),
    ).toBeInTheDocument()
  })

  it('БОЕВОЙ СЕРВЕР БЕЗ SMS — ПОЛЯ ТЕЛЕФОНА НЕТ, ТОЛЬКО TELEGRAM (владелец 15.12.2026)', async () => {
    stubApi({
      '/health': () =>
        json({ ...HEALTH_WITH_PHONE, logins: { google: false, telegram: true, phone: false } }),
    })
    render(<App />)

    expect(
      await screen.findByRole('button', { name: t('signin.telegram.button') }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(t('signin.phone'))).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('signin.getCode') })).not.toBeInTheDocument()
    // Прятать нечего — и кнопки «Нет Telegram?» нет.
    expect(screen.queryByRole('button', { name: t('gate.noTelegram') })).not.toBeInTheDocument()
  })

  it('ОТКРЫЛИ БЕЗ СВЯЗИ — НЕ ПУСТОЙ ЭКРАН: ПРИЧИНА И «ПОПРОБОВАТЬ СНОВА»', async () => {
    let online = false
    stubApi({
      '/health': () => {
        if (!online) throw new TypeError('Failed to fetch')
        return json({
          ...HEALTH_WITH_PHONE,
          logins: { google: false, telegram: true, phone: false },
        })
      },
    })
    render(<App />)

    expect(await screen.findByText(t('signin.error.network'))).toBeVisible()
    online = true
    fireEvent.click(screen.getByRole('button', { name: t('trouble.other.action') }))

    expect(
      await screen.findByRole('button', { name: t('signin.telegram.button') }),
    ).toBeInTheDocument()
    expect(screen.queryByText(t('signin.error.network'))).not.toBeInTheDocument()
  })

  it('ПЕРВЫЙ ЭКРАН: ЗАВЕДЕНИЯ И ОДНА ГЛАВНАЯ КНОПКА; ЦВЕТ И ТЕМА — В ПРОФИЛЕ', async () => {
    stubApi({
      '/v1/venues/showcase': () =>
        json({
          items: [
            {
              tenantId: KATA_ID,
              brandName: 'Kata Beach Kitchen',
              brand: { color: '#0a9be8', logo: null, cover: null },
            },
          ],
        }),
      '/v1/auth/social/telegram/bot': () => json({ botUsername: 'positive_bot' }),
      '/health': () =>
        json({ ...HEALTH_WITH_PHONE, logins: { google: false, telegram: true, phone: false } }),
    })
    render(<App />)

    expect(await screen.findByText('Kata Beach Kitchen')).toBeVisible()
    // Без ссылки — просто карта в Telegram, без приглашения.
    expect(await screen.findByRole('link', { name: t('signin.telegram.button') })).toHaveAttribute(
      'href',
      'https://t.me/positive_bot?startapp',
    )
    expect(screen.queryByRole('radiogroup', { name: t('app.skin.title') })).not.toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: t('lang.label') })).toBeVisible()

    // Остаться в браузере можно — по второй кнопке, через бота.
    fireEvent.click(screen.getByRole('button', { name: t('gate.noTelegram') }))
    expect(screen.getByRole('button', { name: t('gate.telegramStay') })).toBeVisible()
  })

  it('вход по коду открывает карту с баллами и QR', async () => {
    stubApi()
    render(<App />)

    await signIn()

    // Вид A+C: на экране одно заведение. Баллы — баллами, в минорных единицах
    // с сервера: 30 175 → «301,75». Общей суммы 425 нет нигде (круг 1, В3):
    // баллы тратятся только там, где начислены, и касса Kata видит 301,75.
    const kata = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(kata.getByText('301,75')).toBeInTheDocument()
    expect(kata.getByText(/^= 301,75\s฿ скидки$/)).toBeInTheDocument()
    expect(screen.queryByText(/^425/)).not.toBeInTheDocument()

    // Переключатель: чип у каждого заведения, выбрано первое.
    const chips = within(screen.getByRole('navigation', { name: t('card.venues.switch') }))
    const sabai = chips.getByRole('button', { name: /Sabai Thai Massage/ })
    expect(chips.getByRole('button', { name: /Kata Beach Kitchen/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    // Второе заведение — своя карта; группа сравнения помечена, выбор переживает перезагрузку.
    fireEvent.click(sabai)
    const second = within(await screen.findByRole('region', { name: 'Sabai Thai Massage' }))
    expect(second.getByText(t('card.venues.control'))).toBeInTheDocument()
    expect(window.localStorage.getItem('positive.guest.venue')).toBe(
      '44444444-4444-4444-8444-444444444444',
    )

    // QR — на карте, а нажатие открывает его во весь экран.
    await openCode()
  })

  it('возврат на вкладку перечитывает баллы — после покупки цифра свежая (круг 1, В2)', async () => {
    // Одно заведение — одна крупная цифра.
    const [kata] = WALLET_RESPONSE.memberships
    let total = 42_500
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_RESPONSE,
          totalPoints: total,
          memberships: [{ ...kata, points: total }],
        }),
    })
    render(<App />)

    await signIn()
    expect((await screen.findAllByText('425')).length).toBeGreaterThan(0)

    // Касса провела чек, гость вернулся на вкладку с картой через минуту.
    total = 48_750
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'))
    })

    expect((await screen.findAllByText('487,5')).length).toBeGreaterThan(0)
  })

  it('баллы пришли — «За баллы» перечитывается вместе с ними (круг 2, В1)', async () => {
    const [kata] = WALLET_RESPONSE.memberships
    let total = 2_500
    const coffee = (affordable: boolean) =>
      json({
        items: [
          {
            id: '9b6f1c1e-2a54-4c8e-9a51-0d2f6c1b7a10',
            tenantId: kata?.tenantId,
            venue: 'Kata Beach Kitchen',
            name: 'Кофе',
            description: '',
            pointsPrice: 12_000,
            imageUrl: null,
            affordable,
          },
        ],
      })
    stubApi({
      '/v1/guest/wallet': () =>
        json({ ...WALLET_RESPONSE, totalPoints: total, memberships: [{ ...kata, points: total }] }),
      '/v1/guest/catalog': () => coffee(total >= 12_000),
    })
    render(<App />)

    await signIn()
    // Не хватает — подарок говорит, сколько ещё: 120 − 25 = 95 баллов.
    const rewards = within(await screen.findByRole('region', { name: t('rewards.title') }))
    expect(await rewards.findByText('ещё 95 баллов')).toBeInTheDocument()

    // Чек оплачен — баллов стало хватать, гость вернулся на карту.
    total = 16_750
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'))
    })

    expect((await screen.findAllByText('167,5')).length).toBeGreaterThan(0)
    await waitFor(() => {
      expect(rewards.queryByText(/ещё /)).not.toBeInTheDocument()
    })
    expect(rewards.getByText('120 баллов')).toBeInTheDocument()
  })

  it('НОВЫЙ ГОСТЬ: ПУСТАЯ КАРТА С КНОПКОЙ КОДА; ИМЯ ЕСТЬ — ПРИВЕТСТВИЕ ПО ИМЕНИ (вид A+C)', async () => {
    stubApi({
      '/v1/guest/wallet': () => json({ totalPoints: 0, memberships: [], vouchers: [] }),
      '/v1/guest/me': () => json({ ...ME_RESPONSE, displayName: 'Анна' }),
    })
    render(<App />)

    await signIn()

    expect(await screen.findByRole('region', { name: t('hero.emptyTitle') })).toHaveTextContent(
      t('card.empty.title'),
    )
    expect(await findCard()).toBeInTheDocument()
    // Переключателя и плиток нет: выбирать и показывать нечего.
    expect(screen.queryByRole('navigation', { name: t('card.venues.switch') })).toBeNull()
    expect(screen.queryByRole('link', { name: new RegExp(t('home.friend')) })).toBeNull()
    expect(await screen.findByText('Анна')).toBeInTheDocument()
    expect(screen.getByText(t('card.hello'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: t('card.profileOpen') })).toHaveAttribute(
      'href',
      '/profile',
    )
  })

  it('ВСТУПИЛ, ПОКУПОК НЕ БЫЛО — КАРТА ОБЕЩАЕТ ПРИВЕТСТВЕННЫЕ «ПОСЛЕ ПЕРВОЙ ПОКУПКИ» (владелец 15.12.2026)', async () => {
    const [kata] = WALLET_RESPONSE.memberships
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_RESPONSE,
          memberships: [
            {
              ...kata,
              points: 0,
              visitsTotal: 0,
              welcomePending: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
            },
          ],
        }),
    })
    render(<App />)

    await signIn()

    expect(
      await screen.findByText(`🎁 ${t('venues.welcome.purchase').replace('{amount}', '50 ฿')}`),
    ).toBeInTheDocument()
  })

  it('API СТАРШЕ КАРТЫ: ВХОД БЕЗ locale, ПРИГЛАШЕНИЕ БЕЗ earned — КАРТА НЕ ЛОМАЕТСЯ (ревью A+C)', async () => {
    stubApi({
      // Старый API: строгая схема не знает `locale`.
      '/v1/auth/otp/verify': (init) =>
        'locale' in (JSON.parse(init?.body as string) as object)
          ? json({ error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' } }, 400)
          : json(AUTH_RESPONSE),
      // Старый API игнорирует `detail` — ответ без `earned`.
      [`/v1/guest/venues/${KATA_ID}/referral`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          enabled: true,
          code: INVITE_CODE,
          reward: 5_000,
          limit: 10,
          levels: [0, 0, 0],
          invited: 0,
          rewarded: 0,
        }),
    })
    render(<App />)

    await signIn()
    await findCard()
    const verifies = fetchCalls().filter(([input]) => pathOf(input).endsWith('/otp/verify'))
    expect(verifies).toHaveLength(2)

    await goTab('nav.friends')
    await screen.findByText(t('invite.code').replace('{code}', INVITE_CODE))
    expect(screen.getByRole('button', { name: t('invite.open') })).toBeEnabled()
    // Сервер старше экрана: за что платят, не знаем — и не обещаем.
    expect(screen.queryByText(t('friends.how'))).toBeNull()
  })

  it('лист «код для кассы» по кнопке: QR и шесть цифр; закрывается «Готово» и Escape', async () => {
    stubApi({
      '/v1/guest/card-code': () => json({ code: '482173', expiresIn: 300 }),
    })
    render(<App />)

    await signIn()

    // Подписанный токен не запрашивается: он запасной, на случай если цифры не пришли.
    const button = await findCard()
    expect(fetchCalls().some(([input]) => pathOf(input).startsWith('/v1/guest/qr-token'))).toBe(
      false,
    )

    const sheet = await openCode()
    // В QR — шесть цифр, а не токен: сетка 21×21 вместо 57×57 (владелец 16.12.2026).
    expect(sheet.getByRole('img', { name: t('card.qr.alt') })).toHaveAttribute('data-modules', '21')
    // В листе цифры сразу под QR, без кнопки «Нет сканера» (владелец 15.12.2026).
    expect(sheet.queryByRole('button', { name: /сканер|scanner/i })).not.toBeInTheDocument()
    // По три цифры: так кассир не сбивается, набирая код на слух.
    expect(await sheet.findByLabelText(t('card.qr.code'))).toHaveTextContent('482 173')
    expect(sheet.getByText(t('code.timer').replace('{min}', '5'))).toBeInTheDocument()
    // Страница под листом не прокручивается, Tab ходит по кругу внутри листа.
    expect(document.body.style.overflow).toBe('hidden')
    const done = sheet.getByRole('button', { name: t('code.done') })
    done.focus()
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(within(screen.getByRole('dialog')).getAllByRole('button')[0]).toHaveFocus()

    fireEvent.click(sheet.getByRole('button', { name: t('code.done') }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(button).toHaveFocus()
    expect(document.body.style.overflow).toBe('')

    fireEvent.click(button)
    await screen.findByRole('dialog', { name: t('code.title') })
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    // Системное «назад» (Android, жест, кнопка браузера) закрывает лист, а не уводит
    // с карты: лист — шаг в истории (владелец 15.12.2026).
    fireEvent.click(button)
    await screen.findByRole('dialog', { name: t('code.title') })
    act(() => {
      window.history.back()
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(await findCard()).toBeInTheDocument()
  })

  it('местный номер с нулём после +66 уходит без нуля', async () => {
    stubApi()
    render(<App />)

    fireEvent.change(await screen.findByLabelText(t('signin.phone')), {
      target: { value: '+66 0910000951' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('signin.getCode') }))
    await screen.findByText(OTP_RESPONSE.devCode)

    const calls = (
      fetch as unknown as { mock: { calls: Array<[RequestInfo | URL, RequestInit?]> } }
    ).mock.calls
    const request = calls.find(([input]) => pathOf(input).startsWith('/v1/auth/otp/request'))
    expect(JSON.parse(request?.[1]?.body as string)).toMatchObject({ phone: '+66910000951' })
  })

  it('номер без +66, с нулём — тайский; не номер — понятный отказ без запроса (круг 2, В6)', async () => {
    stubApi()
    render(<App />)
    const otpCalls = () =>
      (
        fetch as unknown as { mock: { calls: Array<[RequestInfo | URL, RequestInit?]> } }
      ).mock.calls.filter(([input]) => pathOf(input).startsWith('/v1/auth/otp/request'))

    fireEvent.change(await screen.findByLabelText(t('signin.phone')), {
      target: { value: '12345' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('signin.getCode') }))
    expect(await screen.findByRole('alert')).toHaveTextContent(t('signin.error.phone'))
    expect(otpCalls()).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(t('signin.phone')), {
      target: { value: '0910000922' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('signin.getCode') }))
    await screen.findByText(OTP_RESPONSE.devCode)
    expect(JSON.parse(otpCalls()[0]?.[1]?.body as string)).toMatchObject({
      phone: '+66910000922',
    })
    // Человек видит, куда ушёл код (ревью круга 2, Ж3).
    expect(screen.getByText('+66910000922')).toBeInTheDocument()
  })

  it('перезагрузка с живым refresh открывает карту без входа (круг 1, Б1)', async () => {
    window.localStorage.setItem('positive.guest.refresh', 'stored-refresh')
    stubApi({ '/v1/auth/otp/refresh': () => json(AUTH_RESPONSE) })
    render(<App />)

    await findCard()
    expect(window.localStorage.getItem('positive.guest.refresh')).toBe(AUTH_RESPONSE.refreshToken)
  })

  it('сеть упала на refresh — токен остаётся, следующее открытие войдёт без кода (ревью, Ж2)', async () => {
    window.localStorage.setItem('positive.guest.refresh', 'stored-refresh')
    stubApi({ '/v1/auth/otp/refresh': () => json(AUTH_RESPONSE) })
    const base = fetch
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
        pathOf(input).startsWith('/v1/auth/otp/refresh')
          ? Promise.reject(new TypeError('Failed to fetch'))
          : base(input, init),
      ),
    )
    window.localStorage.setItem(
      'positive.guest.lastCard',
      JSON.stringify({
        owner: AUTH_RESPONSE.guest.id,
        at: Date.now() - 60_000,
        venues: [{ name: 'Kefir', points: 24_000 }],
        code: { value: '482173', until: Date.now() + 60_000 },
      }),
    )
    render(<App />)

    // Вход у гостя есть — просить войти заново было бы неправдой. Баланс и живой код — с
    // прошлого раза.
    expect(await screen.findByRole('heading', { name: t('trouble.offline.title') })).toBeVisible()
    expect(screen.getByText('240 баллов')).toBeVisible()
    expect(screen.getByText('482 173')).toBeVisible()
    expect(window.localStorage.getItem('positive.guest.refresh')).toBe('stored-refresh')

    // Связь вернулась — карта открывается сама.
    vi.stubGlobal('fetch', base)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(await screen.findByRole('region', { name: 'Kata Beach Kitchen' })).toBeInTheDocument()
  })

  it('сервер отверг refresh — токен стирается', async () => {
    window.localStorage.setItem('positive.guest.refresh', 'revoked-refresh')
    stubApi({
      '/v1/auth/otp/refresh': () =>
        json({ error: { code: 'UNAUTHORIZED', message: 'Не удалось войти' } }, 401),
    })
    render(<App />)

    // Не молча на вход: вход истёк — так и говорим.
    expect(await screen.findByRole('heading', { name: t('trouble.session.title') })).toBeVisible()
    expect(window.localStorage.getItem('positive.guest.refresh')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('trouble.session.action') }))
    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
  })

  it('вышел, пока шло обновление, — ответ вход не возвращает', async () => {
    window.localStorage.setItem('positive.guest.refresh', 'stored-refresh')
    let answer: (response: Response) => void = () => undefined
    stubApi({
      '/v1/auth/otp/refresh': () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    render(<App />)
    // Вышли в соседней вкладке: хранилище у них общее.
    window.localStorage.removeItem('positive.guest.refresh')
    answer(json(AUTH_RESPONSE))

    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
    expect(window.localStorage.getItem('positive.guest.refresh')).toBeNull()
  })

  it('соседняя вкладка записала звено того же входа — его не предъявляем', async () => {
    const link = (n: number) => `h.${btoa(JSON.stringify({ familyId: 'one', n }))}.s`
    window.localStorage.setItem('positive.guest.refresh', link(0))
    let answer: (response: Response) => void = () => undefined
    let asked = 0
    stubApi({
      '/v1/auth/otp/refresh': () => {
        asked += 1
        return new Promise<Response>((resolve) => {
          answer = resolve
        })
      },
    })
    render(<App />)
    window.localStorage.setItem('positive.guest.refresh', link(1))
    answer(json({ ...AUTH_RESPONSE, refreshToken: link(2) }))

    await waitFor(() => {
      expect(window.localStorage.getItem('positive.guest.refresh')).toBe(link(2))
    })
    expect(asked).toBe(1)
  })

  it('API старше фронта не знает detail — история всё равно показывается (ревью, О2)', async () => {
    stubApi({
      '/v1/guest/history?offset=0&detail=1': () =>
        json({ error: { code: 'VALIDATION_FAILED', message: 'detail' } }, 400),
      '/v1/guest/history': () =>
        json({
          items: [
            {
              id: '00000000-0000-4000-8000-0000000000aa',
              at: '2026-12-11T10:00:00.000Z',
              tenantId: WALLET_RESPONSE.memberships[0]?.tenantId,
              venue: 'Kata Beach Kitchen',
              type: 'EARN',
              points: 6_250,
              basisAmount: 125_000,
              balanceAfter: 6_250,
            },
          ],
          hasMore: false,
        }),
    })
    render(<App />)
    await signIn()

    await openFromProfile('profile.history')

    expect(await screen.findByRole('heading', { name: t('history.title') })).toBeInTheDocument()
    expect((await screen.findAllByText(new RegExp(t('history.kind.earn')))).length).toBeGreaterThan(
      0,
    )
  })

  it('код подсказывается на экране, пока нет SMS-провайдера', async () => {
    stubApi()
    render(<App />)

    fireEvent.change(await screen.findByLabelText(t('signin.phone')), {
      target: { value: '+66812345678' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('signin.getCode') }))

    expect(await screen.findByText(OTP_RESPONSE.devCode)).toBeInTheDocument()
  })

  it('отказ сервера показывает его сообщение, не выдумывая своего', async () => {
    stubApi({
      '/v1/auth/otp/verify': () =>
        json({ error: { code: 'UNAUTHORIZED', message: 'Не удалось войти' } }, 401),
    })
    render(<App />)

    await signIn()

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось войти')
    expect(screen.getByRole('heading', { level: 1, name: t('signin.title') })).toBeInTheDocument()
  })

  it('СЕРВЕР УПАЛ: КАРТИНКА И ОБЪЯСНЕНИЕ, ТЕКСТ СЕРВЕРА — ТОЛЬКО В ЖУРНАЛ', async () => {
    stubApi({
      '/v1/guest/wallet': () =>
        json({ error: { code: 'INTERNAL', message: 'relation "Wallet" does not exist' } }, 500),
    })
    render(<App />)

    await signIn()

    // У запросов включён retry: 1 (мобильная сеть на острове рвётся), поэтому
    // ошибка доезжает до экрана после повторной попытки — ждём дольше обычного.
    const trouble = await screen.findByRole('alert', {}, { timeout: 5_000 })
    expect(trouble).toHaveTextContent(t('trouble.server.title'))
    expect(trouble).toHaveTextContent(t('trouble.auto'))
    expect(document.body).not.toHaveTextContent('relation')

    const ref = /Номер ошибки ([0-9A-Z]{4})/.exec(trouble.textContent)?.[1]
    const report = fetchCalls().find(([input]) => pathOf(input) === '/v1/client-errors')
    expect(JSON.parse(report?.[1]?.body as string)).toMatchObject({
      ref,
      app: 'guest',
      kind: 'server',
      detail: 'GET /guest/wallet 500 INTERNAL',
    })
  })

  it('СЕРВЕР ЛЕЖИТ: ПОВТОР НЕ МИГАЕТ ЗАСТАВКОЙ, А ОЖИЛ — КАРТА ОТКРЫВАЕТСЯ', async () => {
    let down = true
    stubApi({
      '/v1/guest/wallet': () =>
        down ? json({ error: { code: 'INTERNAL', message: 'x' } }, 500) : json(WALLET_RESPONSE),
    })
    render(<App />)
    await signIn()

    const trouble = await screen.findByRole('alert', {}, { timeout: 5_000 })
    fireEvent.click(within(trouble).getByRole('button', { name: t('trouble.server.action') }))
    await waitFor(() => {
      const asked = fetchCalls().filter(([input]) => pathOf(input).startsWith('/v1/guest/wallet'))
      expect(asked.length).toBeGreaterThan(2)
    })
    // Тот же экран, а не новый: иначе паузы между попытками начинались бы заново.
    expect(trouble).toBeInTheDocument()

    down = false
    expect(
      await screen.findByRole('region', { name: 'Kata Beach Kitchen' }, { timeout: 9_000 }),
    ).toBeInTheDocument()
  }, 20_000)

  it('СВЯЗЬ ПРОПАЛА ПОСРЕДИ РАБОТЫ — «СВЯЗЬ ПОТЕРЯЛАСЬ», А НЕ ВЕЧНАЯ ЗАГРУЗКА', async () => {
    stubApi()
    const base = fetch
    render(<App />)
    await signIn()
    await findCard()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    await goTab('nav.venues')
    expect(
      await screen.findByRole('heading', { name: t('trouble.offline.title') }, { timeout: 5_000 }),
    ).toBeVisible()
    // Баланс — тот, что только что был на карте.
    expect(screen.getByText(/301,75/)).toBeVisible()

    vi.restoreAllMocks()
    vi.stubGlobal('fetch', base)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
  }, 15_000)

  it('НОВОЕ ПОЛЕ В ОТВЕТЕ СЕРВЕРА КАРТУ НЕ РОНЯЕТ (сбой 16.12.2026)', async () => {
    const [kata, ...rest] = WALLET_RESPONSE.memberships
    stubApi({
      '/v1/guest/wallet': () =>
        json({ ...WALLET_RESPONSE, memberships: [{ ...kata, partnerBadge: true }, ...rest] }),
    })
    render(<App />)
    await signIn()

    expect(await screen.findByRole('region', { name: 'Kata Beach Kitchen' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ОТВЕТ НЕ РАЗОБРАТЬ, А НОВАЯ СБОРКА ЕСТЬ — «ОБНОВИТЬ», А НЕ «ПОПРОБОВАТЬ СНОВА»', async () => {
    build.installed = 10
    stubApi({
      '/v1/guest/wallet': () => json({ totalPoints: 'много' }),
      '/v1/app-releases/guest': () =>
        json({ app: 'guest', build: 11, apkUrl: 'https://github.com/x/y/releases/a.apk' }),
    })
    render(<App />)
    await signIn()

    const trouble = within(await screen.findByRole('alert', {}, { timeout: 5_000 }))
    expect(await trouble.findByText(t('trouble.update.title'))).toBeVisible()
    expect(trouble.getByRole('link', { name: t('update.download') })).toBeVisible()
    expect(trouble.queryByRole('button', { name: t('trouble.other.action') })).toBeNull()
    expect(document.body).not.toHaveTextContent('invalid_type')
  })

  it('В БРАУЗЕРЕ «ОБНОВИТЬ» — ПЕРЕЗАГРУЗКА, НО ОДИН РАЗ: НЕ ПОМОГЛО — ЧЕСТНО «НЕ ТАК»', async () => {
    const broken = { '/v1/guest/wallet': () => json({ totalPoints: 'без новой сборки' }) }
    stubApi(broken)
    const { unmount } = render(<App />)
    await signIn()
    expect(
      await screen.findByRole('button', { name: t('trouble.update.action') }, { timeout: 5_000 }),
    ).toBeVisible()
    const ref = /[0-9A-Z]{4}$/.exec(screen.getByRole('alert').textContent)?.[0] ?? ''
    unmount()

    window.sessionStorage.setItem('positive.guest.reloadedFor', ref)
    render(<App />)
    expect(
      await screen.findByRole('button', { name: t('trouble.other.action') }, { timeout: 5_000 }),
    ).toBeVisible()
  })

  it('ПОКАЗЫВАЕТ ПОДАРОК С КОДОМ, ЗАВЕДЕНИЕМ И СРОКОМ', async () => {
    // Ради этого экрана и строилась партнёрская механика: до сих пор подарок
    // существовал только в базе, и гость о нём не знал.
    stubApi()
    render(<App />)

    await signIn()

    // Под картой Kata — плитка-напоминание со ссылкой на раздел подарков (вид A+C).
    const tile = await screen.findByRole('link', { name: /Ролл Филадельфия в подарок/ })
    expect(tile).toHaveAttribute('href', '/gifts')
    expect(within(tile).getByText('KATA-200-9K2P')).toBeInTheDocument()

    // Сами подарки — на своём экране (плитка ведёт туда).
    fireEvent.click(tile)
    await screen.findByRole('heading', { name: t('gifts.title') })

    // Смотрим ИМЕННО в раздел подарков: то же заведение есть и на карте,
    // и проверка без границы прошла бы по чужой строке.
    const gifts = within(screen.getByRole('region', { name: t('card.vouchers.title') }))
    expect(gifts.getByText('Ролл Филадельфия в подарок')).toBeInTheDocument()

    // Код — главное на экране: его показывают кассиру.
    expect(gifts.getByText('KATA-200-9K2P')).toBeInTheDocument()
    expect(gifts.getByText('Kata Beach Kitchen')).toBeInTheDocument()
    // Шаги приходят с сервера, а не собираются здесь: иначе языки разъедутся.
    expect(gifts.getByText('Закажите на 800 ฿ или больше')).toBeInTheDocument()
  })

  it('ПОДАРОК БЕЗ НАЗВАНИЯ ВСЁ РАВНО ПОКАЗЫВАЕТСЯ', async () => {
    // У акции может не быть текстов. Скрыть такой подарок значило бы отобрать
    // у гостя то, что ему уже выдали, из-за незаполненного поля.
    stubApi()
    render(<App />)

    await signIn()
    await openFromProfile('profile.gifts')

    expect(await screen.findByText('SABAI-1DAY')).toBeInTheDocument()
    expect(screen.getByText(t('card.vouchers.noTitle'))).toBeInTheDocument()
    // Последний день назван словами, а не числом «0».
    expect(screen.getByText(t('card.vouchers.lastDay'))).toBeInTheDocument()
  })

  it('без подарков раздела нет вовсе', async () => {
    // Пустой раздел «Ваши подарки» выглядел бы как поломка, а не как норма.
    stubApi({ '/v1/guest/wallet': () => json(WALLET_WITHOUT_VOUCHERS) })
    render(<App />)

    await signIn()

    expect((await screen.findAllByText('Kata Beach Kitchen')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('region', { name: t('card.vouchers.title') })).not.toBeInTheDocument()
  })

  it('в профиле переключает тему на противоположную', async () => {
    stubApi()
    render(<App />)
    await signIn()
    await goTab('nav.profile')
    await screen.findByRole('heading', { name: t('profile.look') })
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).not.toBeNull()
    })

    const before = document.documentElement.getAttribute('data-theme')
    // Подпись кнопки зависит от текущей темы: ищем ту, что предлагает
    // противоположную — она на экране ровно одна.
    const toggle =
      screen.queryByRole('button', { name: t('app.theme.toLight') }) ??
      screen.getByRole('button', { name: t('app.theme.toDark') })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).not.toBe(before)
    })
  })
})

describe('Баллы сгорят', () => {
  it('БАЛЛАМИ, КАК БАЛАНС НА КАРТЕ: «60 БАЛЛОВ СГОРЯТ …»', async () => {
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_RESPONSE,
          memberships: WALLET_RESPONSE.memberships.map((m) =>
            m.brandName === 'Kata Beach Kitchen'
              ? { ...m, expiring: { points: 6_000, at: '2026-10-20T10:00:00.000Z' } }
              : m,
          ),
        }),
    })
    render(<App />)

    await signIn()

    const venues = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    // Фраза буквально, а не из словаря: «60,00 ฿ баллов сгорят» уже возвращалось
    // при слиянии веток, и тест через t() его бы не заметил.
    expect(venues.getByText(/^60 баллов сгорят /)).toBeInTheDocument()
  })
})

const KATA_ID = '33333333-3333-4333-8333-333333333333'
const INVITE_CODE = '7KQ2MX4P'

/** Вызовы подменённого fetch: адрес и параметры запроса. */
const fetchCalls = (): Array<[RequestInfo | URL, RequestInit | undefined]> =>
  (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as Array<
    [RequestInfo | URL, RequestInit | undefined]
  >

describe('Пригласить друга', () => {
  it('ССЫЛКА ДРУГА, ОТКРЫТАЯ ДО ВХОДА, ПРИНИМАЕТСЯ СРАЗУ ПОСЛЕ ВХОДА', async () => {
    // Друг открыл ссылку, ещё не войдя: вход срезал бы адрес, а код должен дожить.
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&ref=${INVITE_CODE.toLowerCase()}`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/referral/accept`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', joined: true }),
    })
    render(<App />)

    await signIn()

    expect(
      await screen.findByText(t('invite.claim.joined').replace('{venue}', 'Kata Beach Kitchen')),
    ).toBeInTheDocument()

    const accept = fetchCalls().find(([input]) => pathOf(input).endsWith('/referral/accept'))
    expect(JSON.parse(accept?.[1]?.body as string)).toEqual({ code: INVITE_CODE })
    // Адрес очищен: перезагрузка карты не отправит приглашение второй раз.
    expect(window.location.search).toBe('')
  })

  it('СВОЯ ССЫЛКА — СОВЕТ ОТПРАВИТЬ ЕЁ ДРУЗЬЯМ, И ОТКАЗ НЕ ПОВТОРИТСЯ ПРИ СЛЕДУЮЩЕМ ОТКРЫТИИ', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&ref=${INVITE_CODE}`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/referral/accept`]: () =>
        json(
          {
            error: { code: 'SELF_REFERRAL', message: 'Свою ссылку можно только отправить друзьям' },
          },
          409,
        ),
    })
    render(<App />)

    await signIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(t('invite.claim.self'))
    expect(window.localStorage.getItem('positive.guest.invite')).toBeNull()
  })

  it('ССЫЛКА С КОДОМ И СКОЛЬКО ДРУЗЕЙ ПРИШЛО — ТОЛЬКО ТАМ, ГДЕ ЗА ДРУЗЕЙ ДАЮТ БАЛЛЫ', async () => {
    stubApi({
      // «+50 баллов» обещаем, только когда сервер сказал, что платят баллами, а не деньгами.
      [`/v1/guest/venues/${KATA_ID}/page`]: () =>
        json({
          tenantId: KATA_ID,
          brand: { color: null, logo: null, cover: null },
          vertical: 'RESTAURANT',
          address: null,
          mode: 'CASHBACK',
          earnRate: 5,
          redeemRate: 50,
          rating: null,
          friendReward: 'POINTS',
          welcome: null,
          progress: null,
          tiers: [],
        }),
      [`/v1/guest/venues/${KATA_ID}/referral`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          enabled: true,
          code: INVITE_CODE,
          reward: 5_000,
          limit: 10,
          levels: [0, 0, 0],
          invited: 3,
          rewarded: 2,
          earned: 22_500,
        }),
    })
    render(<App />)

    await signIn()

    // На главной — что это даст; код приглашения при взгляде на карту не заводится.
    const call = await screen.findByRole('link', { name: new RegExp(t('home.friend')) })
    await waitFor(() => {
      expect(call).toHaveTextContent('+50баллов вам')
    })
    expect(fetchCalls().some(([input]) => /\/referral(\?|$)/.test(pathOf(input)))).toBe(false)

    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { clipboard: { writeText } }),
    )
    fireEvent.click(call)
    expect(
      await screen.findByText(t('invite.code').replace('{code}', INVITE_CODE)),
    ).toBeInTheDocument()
    // Одно нажатие — ссылка с кодом. Системного окна здесь нет — она копируется.
    fireEvent.click(screen.getByRole('button', { name: t('invite.open') }))
    expect(await screen.findByText(t('invite.copied'))).toBeVisible()
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/?venue=${KATA_ID}&ref=${INVITE_CODE}`,
    )
  })
})

describe('Друзья', () => {
  const FRIENDS = {
    tenantId: KATA_ID,
    mode: 'POINTS',
    reward: 10_000,
    rewardLimit: 10,
    welcome: { amount: 12_000, trigger: 'ON_FIRST_PURCHASE' },
    invited: 2,
    came: 1,
    circles: [{ level: 1, pct: 5, friends: 2, earned: 16_300 }],
    rewards: 10_000,
    earned: 26_300,
  }
  const EARNINGS = {
    tenantId: KATA_ID,
    mode: 'POINTS',
    earned: 26_300,
    earnedRecent: 21_000,
    toPay: 0,
    paidOut: 0,
    friendsTotal: 2,
    friends: [
      { name: 'Анна К.', purchases: 6, earned: 26_300, joinedAt: '2026-11-02T10:00:00.000Z' },
      { name: null, purchases: 0, earned: 0, joinedAt: '2026-12-01T10:00:00.000Z' },
    ],
  }

  const open = async (
    friends: object,
    earnings: object,
    more: Record<string, () => Response> = {},
  ): Promise<void> => {
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    stubApi({
      ...more,
      [`/v1/guest/venues/${KATA_ID}/friends`]: () => json(friends),
      [`/v1/guest/venues/${KATA_ID}/referral/earnings`]: () => json(earnings),
    })
    render(<App />)
    await signIn()
    await goTab('nav.friends')
  }

  it('ФИКСИРОВАННЫЕ 100 И 5%: НА ПЕРВОЙ ПОКУПКЕ — И ТО И ДРУГОЕ, ЛИМИТ ТОЛЬКО У СОТНИ', async () => {
    await open(FRIENDS, EARNINGS)

    const how = within(await screen.findByRole('region', { name: t('friends.how') }))
    const [reward, share] = how.getAllByRole('listitem')
    expect(reward).toHaveTextContent('100когда друг купит впервые. За первых 10 друзей')
    expect(share).toHaveTextContent('5%с каждой покупки друга, и с первой тоже. Без ограничений')
    expect(how.getByText(t('friends.how.money'))).toBeVisible()
    const card = within(screen.getByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(card.getByText(t('friends.plusShare').replace('{pct}', '5'))).toBeVisible()
    expect(card.getByText(t('friends.onBuy'))).toBeVisible()
  })

  it('МОЯ СЕТЬ: СВОИ ПОИМЁННО, КТО УЖЕ КУПИЛ И СКОЛЬКО ПРИНЁС; БЕЗ ИМЕНИ — «ГОСТЬ»', async () => {
    await open(FRIENDS, EARNINGS)

    const network = within(await screen.findByRole('region', { name: t('network.title') }))
    const [anna, guest] = await network.findAllByRole('listitem')
    expect(anna).toHaveTextContent('Анна К.')
    expect(anna).toHaveTextContent('+263')
    expect(guest).toHaveTextContent(t('network.noName'))
    expect(guest).toHaveTextContent(t('network.waiting'))
    expect(network.getByText(t('network.came')).nextSibling).toHaveTextContent('1')
    expect(network.getByText(t('network.invited')).nextSibling).toHaveTextContent('2')
    // Второй и третий круг не настроены — о них ни слова.
    expect(network.queryByText(t('friends.circle.2'))).toBeNull()
  })

  it('«12 ИЗ 15 НОВЫХ ГОСТЕЙ» — КОГДА ОТВЕТИЛ СЕРВЕР; ПАРТНЁРУ БАЛЛОВ НЕ ОБЕЩАЕМ', async () => {
    const progress = (state: string, came: number) => ({
      '/v1/guest/partner-progress': () => json({ state, came, need: 15 }),
    })
    await open(FRIENDS, EARNINGS)
    await screen.findByRole('region', { name: t('friends.how') })
    // Сервер о программе ещё не знает — ни полосы, ни ошибки.
    expect(screen.queryByText(/новых гостей/)).toBeNull()
    cleanup()

    await open(FRIENDS, EARNINGS, progress('COUNTING', 12))
    const road = within(await screen.findByRole('region', { name: '12 из 15 новых гостей' }))
    expect(road.getByText(t('road.left').replace('{n}', '3'))).toBeVisible()
    expect(road.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '80')
    cleanup()

    await open(FRIENDS, EARNINGS, progress('READY', 16))
    expect(await screen.findByRole('link', { name: t('road.action') })).toHaveAttribute(
      'href',
      '/partner',
    )
    expect(screen.getByText('15 из 15 новых гостей')).toBeVisible()
    cleanup()

    // Состояние из будущего этой сборке незнакомо — полосы нет, экран цел.
    await open(FRIENDS, EARNINGS, progress('FROZEN', 3))
    await screen.findByRole('region', { name: t('friends.how') })
    expect(screen.queryByText(/новых гостей/)).toBeNull()
    cleanup()

    await open(FRIENDS, EARNINGS, {
      '/v1/guest/partner-progress': () =>
        json({ state: 'PARTNER', came: 16, need: 15, due: 125_000 }),
    })
    expect(await screen.findByText(/Можно получить 1\s250\s฿/)).toBeVisible()
    expect(await screen.findByText(t('road.partner'))).toBeVisible()
    expect(screen.queryByRole('region', { name: t('friends.how') })).toBeNull()
    expect(screen.queryByText(t('friends.afterBuy'))).toBeNull()
  }, 20_000)

  it('ДАЛЬНИЙ КРУГ — ТОЛЬКО ЕСЛИ НАСТРОЕН И ТОЛЬКО ЧИСЛОМ', async () => {
    const far = { level: 3, pct: 0.5, friends: 4, earned: 700 }
    await open({ ...FRIENDS, circles: [...FRIENDS.circles, far] }, EARNINGS)

    expect(await screen.findByText(t('friends.circle.3'))).toBeVisible()
    expect(screen.getByText('4 человека')).toBeVisible()
    expect(screen.queryByText(t('friends.circle.2'))).toBeNull()
  })

  it('ДЕНЬГАМИ: «ВАМ 100 ฿» И СКОЛЬКО К ВЫПЛАТЕ', async () => {
    // Владелец 07.12.2026: тот, кто привёл, «должен увидеть, сколько он заработал».
    await open(
      { ...FRIENDS, mode: 'CASH' },
      { ...EARNINGS, mode: 'CASH', toPay: 18_400, paidOut: 50_100 },
    )

    const card = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(await card.findByText(/^100\s฿$/)).toBeVisible()
    expect(await screen.findByText(/к выплате 184\s฿/)).toBeVisible()
    expect(screen.getByText(/^\+263\s฿$/)).toBeVisible()
  })
})

describe('Подарок за баллы', () => {
  const gift = (n: number, name: string, pointsPrice: number, affordable: boolean) => ({
    id: `9b6f1c1e-2a54-4c8e-9a51-0d2f6c1b7a1${String(n)}`,
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    name,
    description: n === 1 ? 'Двойной эспрессо и горячая вода.' : '',
    pointsPrice,
    imageUrl: null,
    affordable,
  })

  it('ПОДАРОК НА ГЛАВНОЙ ОТКРЫВАЕТСЯ: ЦЕНА, СКОЛЬКО НЕ ХВАТАЕТ, КОД И ДРУГИЕ ПОДАРКИ', async () => {
    stubApi({
      '/v1/guest/catalog': () =>
        json({
          items: [
            gift(1, 'Американо | Americano', 40_000, false),
            gift(2, 'Сырники | Syrniki', 90_000, false),
          ],
        }),
    })
    render(<App />)
    await signIn()

    const near = await screen.findByRole('link', { name: /Американо/ })
    // Гостю — на его языке, без черты.
    expect(near).toHaveTextContent('Американоещё 98,25 балла')
    expect(screen.queryByText(/\|/)).toBeNull()
    fireEvent.click(near)

    const page = within(await screen.findByRole('region', { name: 'Американо' }))
    expect(page.getByText('400 баллов')).toBeVisible()
    expect(page.getByText('Двойной эспрессо и горячая вода.')).toBeVisible()
    expect(page.getByText('У вас 301,75 балла, не хватает 98,25 балла')).toBeVisible()
    await openCode()
    fireEvent.click(screen.getByRole('button', { name: t('code.done') }))

    // Другой подарок — таким же экраном.
    fireEvent.click(await screen.findByRole('link', { name: /Сырники/ }))
    expect(await screen.findByRole('region', { name: 'Сырники' })).toBeInTheDocument()
  })

  it('подарок убрали, пока гость шёл по старой ссылке, — главная, а не пустой экран', async () => {
    window.history.replaceState(null, '', '/gift/9b6f1c1e-2a54-4c8e-9a51-0d2f6c1b7a19')
    stubApi({ '/v1/guest/catalog': () => json({ items: [] }) })
    render(<App />)
    await signIn()
    await waitFor(() => {
      expect(window.location.pathname).toBe('/')
    })
  })
})

describe('Страница заведения', () => {
  const tier = (name: string, earnRate: number, state: string, visitsOver: number | null) => ({
    name,
    earnRate,
    redeemRate: 50,
    spentOver: null,
    visitsOver,
    friendsOver: null,
    state,
  })
  const PAGE = {
    tenantId: KATA_ID,
    brand: { color: '#0a9be8', logo: null, cover: null },
    vertical: 'RESTAURANT',
    address: 'Камала',
    mode: 'CASHBACK',
    earnRate: 5,
    redeemRate: 50,
    rating: { average: 4.9, count: 128 },
    friendReward: 'POINTS',
    welcome: null,
    progress: 0.62,
    tiers: [
      tier('Новичок', 3, 'DONE', null),
      tier('Свой', 5, 'CURRENT', 4),
      tier('Золото', 7, 'NEXT', 7),
    ],
  }
  const pageAt = `/v1/guest/venues/${KATA_ID}/page`

  it('НА ГЛАВНОЙ — КНОПКА, А НЕ ЖИВОЙ КОД (владелец 26.12.2026); РЕЙТИНГ И СТАВКИ — С СЕРВЕРА', async () => {
    stubApi({
      [pageAt]: () => json(PAGE),
      '/v1/guest/card-code': () => json({ code: '482173', expiresIn: 300 }),
    })
    render(<App />)
    await signIn()

    const card = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(card.getByRole('button', { name: new RegExp(t('code.open')) })).toBeVisible()
    // Прочти кассир код с главной — «Коплю / Трачу» гость не увидел бы.
    expect(screen.queryByText('482 173')).toBeNull()
    expect(screen.queryByRole('img', { name: t('card.qr.alt') })).toBeNull()
    expect(
      await screen.findByRole('link', { name: new RegExp(`Свой\\s*5% ${t('rates.back')}`) }),
    ).toHaveAttribute('href', '/status')
    expect(screen.getByText('★ 4,9')).toBeVisible()
    expect(screen.getByText(/128 отзывов/)).toBeVisible()
  })

  it('«КАК ПОТРАТИТЬ»: ШАГИ, ПРИМЕР С ДОЛЕЙ ЗАВЕДЕНИЯ И КОД (владелец 25.12.2026)', async () => {
    stubApi({
      [pageAt]: () => json(PAGE),
      '/v1/guest/card-code': () => json({ code: '482173', expiresIn: 300 }),
    })
    render(<App />)
    await signIn()
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(t('spend.how')) }))

    expect(await screen.findByText('1 балл = 1 ฿')).toBeVisible()
    expect(screen.getByText(/У вас 301,75 балла\. Где тратить: Kata Beach Kitchen/)).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    // Сервер старше карты: «Трачу» на главной нет — учим просить словами.
    expect(screen.getByText(t('spend.say'))).toBeVisible()
    expect(await screen.findByText('Чек 600 ฿: 300 баллов и 300 ฿ деньгами.')).toBeVisible()
    await openCode()
  })

  it('ЗАВЕДЕНИЕ БАЛЛЫ НЕ ПРИНИМАЕТ — «КАК ПОТРАТИТЬ» НЕ ЗОВЁМ', async () => {
    stubApi({ [pageAt]: () => json({ ...PAGE, redeemRate: 0 }) })
    render(<App />)
    await signIn()
    await screen.findByText(new RegExp(t('rates.back')))
    expect(screen.queryByRole('link', { name: new RegExp(t('spend.how')) })).toBeNull()
  })

  it('СВЯЗЬ ПРОПАЛА И КОД ИСТЁК — ГОВОРИМ ОБ ЭТОМ, А НЕ ПОКАЗЫВАЕМ МЁРТВЫЙ QR', async () => {
    let alive = true
    stubApi({
      '/v1/guest/card-code': () => {
        if (!alive) throw new TypeError('Failed to fetch')
        return json({ code: '482173', expiresIn: 1 })
      },
    })
    render(<App />)
    await signIn()

    const sheet = await openCode()
    expect(sheet.getByText('482 173')).toBeVisible()
    alive = false
    expect(await sheet.findByText(t('card.qr.expired'), {}, { timeout: 3_000 })).toBeVisible()
    expect(sheet.queryByText('482 173')).toBeNull()
  })

  it('ОТЗЫВОВ НЕТ — СТРОКИ РЕЙТИНГА НЕТ; СЕРВЕР СТАРШЕ ЭКРАНА — КОД И БАЛЛЫ НА МЕСТЕ', async () => {
    stubApi({ [pageAt]: () => json({ ...PAGE, rating: null }) })
    const { unmount } = render(<App />)
    await signIn()
    expect(await screen.findByText('Камала')).toBeVisible()
    expect(screen.queryByText(/★ \d/)).toBeNull()
    unmount()

    window.localStorage.clear()
    stubApi({ [pageAt]: () => json({ error: { code: 'NOT_FOUND', message: 'нет' } }, 404) })
    render(<App />)
    await signIn()
    const card = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(card.getByText('301,75')).toBeVisible()
    expect(screen.queryByText(new RegExp(t('rates.back')))).toBeNull()
  })

  it('ДРУГОЙ ГОСТЬ НА ТОМ ЖЕ ТЕЛЕФОНЕ НЕ ВИДИТ КОДА ПРЕЖНЕГО', async () => {
    let code = '482173'
    stubApi({
      [pageAt]: () => json(PAGE),
      '/v1/guest/card-code': () => json({ code, expiresIn: 300 }),
    })
    render(<App />)
    await signIn()
    expect((await openCode()).getByText('482 173')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: t('code.done') }))
    await screen.findByText('Камала')
    // Запомнена вывеска, а не ставки гостя.
    expect(window.localStorage.getItem(`positive.guest.page.${KATA_ID}`)).toContain('"earnRate":0')

    await goTab('nav.profile')
    fireEvent.click(await screen.findByRole('button', { name: t('card.signOut') }))
    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
    code = '915206'
    const seen: string[] = []
    const watch = new MutationObserver(() => seen.push(document.body.textContent))
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })
    await signIn()
    expect((await openCode()).getByText('915 206')).toBeVisible()
    watch.disconnect()
    expect(seen.some((text) => text.includes('482 173'))).toBe(false)
  })

  it('ВЫШЕЛ — УВЕДОМЛЕНИЯ ЭТОГО БРАУЗЕРА ЕМУ БОЛЬШЕ НЕ ИДУТ, ПОДПИСКА СНЯТА', async () => {
    const unsubscribe = vi.fn(() => Promise.resolve(true))
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc'
    const registration = {
      pushManager: {
        getSubscription: () =>
          Promise.resolve({
            endpoint,
            unsubscribe,
            toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
          }),
      },
    }
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve(registration),
        getRegistration: () => Promise.resolve(registration),
      },
    })
    try {
      const claimed = vi.fn()
      stubApi({
        '/v1/guest/push/subscribe': () => {
          claimed()
          return json({ ok: true })
        },
        '/v1/guest/push/unsubscribe': () => json({ ok: true }),
      })
      render(<App />)
      await signIn()
      await waitFor(() => {
        expect(claimed).toHaveBeenCalled()
      })

      await goTab('nav.profile')
      fireEvent.click(await screen.findByRole('button', { name: t('card.signOut') }))
      await screen.findByRole('heading', { level: 1, name: t('signin.title') })
      expect(unsubscribe).toHaveBeenCalledOnce()
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker')
    }
  })

  it('МОЙ СТАТУС: ЛЕСТНИЦА ЗАВЕДЕНИЯ, ГДЕ Я И ЧТО ДАСТ СЛЕДУЮЩИЙ', async () => {
    stubApi({ [pageAt]: () => json(PAGE) })
    render(<App />)
    await signIn()

    fireEvent.click(await screen.findByRole('link', { name: /Статус\s*Свой/ }))
    // До следующего — любым из способов, поэтому между ними «или».
    const ways = [
      t('card.tier.spentLeft').replace('{amount}', '2 500 ฿'),
      t('card.tier.visitsLeft').replace('{n}', '3'),
    ].join(` ${t('card.tier.or')} `)
    expect(await screen.findByText(ways.replace(/\s/g, ' '))).toBeVisible()
    const steps = within(await screen.findByRole('region', { name: t('status.all') }))
    const [start, mine, next] = steps.getAllByRole('listitem')
    expect(start).toHaveTextContent(t('status.start'))
    expect(mine).toHaveAttribute('aria-current', 'step')
    // Порог «больше 4» гостю — «от 5».
    expect(mine).toHaveTextContent(t('status.visits').replace('{n}', '5'))
    expect(next).toHaveTextContent(t('status.next'))
    expect(
      screen.getByText(t('status.better').replace('{next}', '7').replace('{now}', '5')),
    ).toBeVisible()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62')
  })
})

describe('Ссылка источника', () => {
  it('ССЫЛКА ТАБЛИЧКИ, ОТКРЫТАЯ ДО ВХОДА, ДЕЛАЕТ ГОСТЕМ ЗАВЕДЕНИЯ СРАЗУ ПОСЛЕ ВХОДА', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&src=tbr2k7qx`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/join`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', joined: true }),
    })
    render(<App />)

    await signIn()

    expect(
      await screen.findByText(
        t('invite.claim.joinedChannel').replace('{venue}', 'Kata Beach Kitchen'),
      ),
    ).toBeInTheDocument()

    const join = fetchCalls().find(([input]) => pathOf(input).endsWith('/join'))
    expect(JSON.parse(join?.[1]?.body as string)).toEqual({ channel: 'TBR2K7QX' })
    // Табличка — не приглашение друга: принятия приглашения нет.
    expect(fetchCalls().some(([input]) => pathOf(input).includes('/referral/accept'))).toBe(false)
    expect(window.location.search).toBe('')
  })

  it('В ЗАВЕДЕНИИ НЕТ БАЛЛОВ — НИ НА ВХОДЕ, НИ ПОСЛЕ НЕГО ИХ НЕ ОБЕЩАЕМ', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&src=tbr2k7qx`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/invite-preview`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          inviterName: null,
          welcome: null,
          mode: 'CASHBACK',
          earnRate: 0,
        }),
      [`/v1/guest/venues/${KATA_ID}/join`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', joined: true }),
    })
    render(<App />)
    expect(await screen.findByText(t('gate.sub.plain'))).not.toHaveTextContent(/балл/i)

    await signIn()
    expect(
      await screen.findByText(
        t('invite.claim.joinedVisits').replace('{venue}', 'Kata Beach Kitchen'),
      ),
    ).toBeInTheDocument()
  })

  it('выключенная табличка — гость узнаёт, что ссылка не действует', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&src=TBR2K7QX`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/join`]: () =>
        json({ error: { code: 'CHANNEL_NOT_FOUND', message: 'Ссылка не найдена' } }, 404),
    })
    render(<App />)

    await signIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(t('invite.claim.linkNotFound'))
  })
})

describe('Сообщения о баллах и подарках', () => {
  it('ГОСТЬ ВЫКЛЮЧАЕТ ИХ В ПРОФИЛЕ — ВЫБОР УХОДИТ НА СЕРВЕР И ВИДЕН СРАЗУ', async () => {
    const sent: unknown[] = []
    stubApi({
      '/v1/guest/me/notices': (init) => {
        if (init?.method === 'PUT') {
          sent.push(JSON.parse(init.body as string))
          return json({ points: false })
        }
        return json({ points: true })
      },
    })
    render(<App />)
    await signIn()
    await findCard()
    await goTab('nav.profile')

    const section = within(await screen.findByRole('region', { name: t('pointsNotices.title') }))
    fireEvent.click(section.getByRole('button', { name: t('pointsNotices.disable') }))

    expect(await section.findByText(t('pointsNotices.off'))).toBeInTheDocument()
    expect(sent).toEqual([{ points: false }])
  })
})

describe('День рождения', () => {
  const WITHOUT_BIRTHDAY = { ...ME_RESPONSE, birthday: null }

  const enterDate = async (value: string): Promise<ReturnType<typeof within>> => {
    const section = within(await screen.findByRole('region', { name: t('birthday.title') }))
    fireEvent.change(section.getByLabelText(t('birthday.date')), { target: { value } })
    fireEvent.click(section.getByRole('button', { name: t('birthday.next') }))
    return section
  }

  it('ГОСТЬ УКАЗЫВАЕТ ДЕНЬ РОЖДЕНИЯ ОДИН РАЗ: ДАТА УХОДИТ ТОЛЬКО ПОСЛЕ ПОДТВЕРЖДЕНИЯ', async () => {
    stubApi({
      '/v1/guest/me/birthday': () => json(ME_RESPONSE),
      '/v1/guest/me': () => json(WITHOUT_BIRTHDAY),
    })
    render(<App />)

    await signIn()
    const section = await enterDate('1990-09-17')

    expect(
      section.getByText(t('birthday.check').replace('{date}', '17.09.1990')),
    ).toBeInTheDocument()
    expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/me/birthday'))).toBe(false)

    fireEvent.click(section.getByRole('button', { name: t('birthday.confirm') }))

    expect(await section.findByRole('status')).toHaveTextContent(t('birthday.saved'))
    const put = fetchCalls().find(([input]) => pathOf(input).endsWith('/me/birthday'))
    expect(put?.[1]?.method).toBe('PUT')
    expect(JSON.parse(put?.[1]?.body as string)).toEqual({ date: '1990-09-17' })
  })

  it('ДАТА ИЗ БУДУЩЕГО НЕ ДОХОДИТ ДАЖЕ ДО ПОДТВЕРЖДЕНИЯ', async () => {
    stubApi({ '/v1/guest/me': () => json(WITHOUT_BIRTHDAY) })
    render(<App />)

    await signIn()
    const section = await enterDate('2999-01-01')

    expect(section.getByText(t('birthday.problem.range'))).toBeInTheDocument()
    expect(section.queryByRole('button', { name: t('birthday.confirm') })).not.toBeInTheDocument()
  })

  it('ДАТА УЖЕ УКАЗАНА С ДРУГОГО ТЕЛЕФОНА — ГОСТЬ ВИДИТ ОТВЕТ, А НЕ ПОЛОМКУ', async () => {
    stubApi({
      '/v1/guest/me/birthday': () =>
        json({ error: { code: 'BIRTHDAY_ALREADY_SET', message: 'День рождения уже указан' } }, 409),
      '/v1/guest/me': () => json(WITHOUT_BIRTHDAY),
    })
    render(<App />)

    await signIn()
    const section = await enterDate('1990-09-17')
    fireEvent.click(section.getByRole('button', { name: t('birthday.confirm') }))

    expect(await section.findByRole('alert')).toHaveTextContent(t('birthday.already'))
  })

  it('ДЕНЬ РОЖДЕНИЯ УЖЕ УКАЗАН — ВОПРОСА НА КАРТЕ НЕТ', async () => {
    stubApi()
    render(<App />)

    await signIn()
    await findCard()
    await waitFor(() => {
      expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/guest/me'))).toBe(true)
    })
    // Ответ профиля успевает дойти до экрана: без паузы тест прошёл бы и на вопросе.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(screen.queryByRole('region', { name: t('birthday.title') })).not.toBeInTheDocument()
  })
})

describe('Оценка визита', () => {
  const VISIT = {
    ledgerEntryId: '5a5a5a5a-5a5a-45a5-85a5-5a5a5a5a5a5a',
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    visitedAt: '2026-09-15T12:40:00.000Z',
    amount: 45_000,
  }

  const REVIEWED = {
    id: '6b6b6b6b-6b6b-46b6-86b6-6b6b6b6b6b6b',
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    rating: 2,
    tags: ['SERVICE'],
    comment: 'Ждали заказ сорок минут',
    reply: 'Нам очень жаль. Напишите, что случилось, — разберёмся.',
    repliedAt: '2026-09-15T13:02:11.000Z',
    createdAt: '2026-09-15T13:02:11.000Z',
  }

  const rate = async (): Promise<ReturnType<typeof within>> => {
    const section = within(
      await screen.findByRole('region', {
        name: t('review.title').replace('{venue}', 'Kata Beach Kitchen'),
      }),
    )

    // Без звезды отправлять нечего — кнопки ещё нет.
    expect(section.queryByRole('button', { name: t('review.send') })).not.toBeInTheDocument()

    fireEvent.click(section.getByRole('button', { name: t('review.star').replace('{n}', '2') }))
    fireEvent.click(section.getByRole('button', { name: t('review.tag.SERVICE') }))
    fireEvent.change(section.getByLabelText(t('review.comment')), {
      target: { value: '  Ждали заказ сорок минут  ' },
    })
    fireEvent.click(section.getByRole('button', { name: t('review.send') }))

    return section
  }

  it('ГОСТЬ СТАВИТ «2» С ТЕМОЙ И КОММЕНТАРИЕМ — И СРАЗУ ВИДИТ ОТВЕТ ЗАВЕДЕНИЯ', async () => {
    stubApi({
      '/v1/guest/reviews': (init) =>
        init?.method === 'POST' ? json(REVIEWED, 201) : json({ pending: [VISIT], items: [] }),
    })
    render(<App />)

    await signIn()
    await rate()

    expect(await screen.findByText(REVIEWED.reply)).toBeInTheDocument()

    const post = fetchCalls().find(
      ([input, init]) => pathOf(input).endsWith('/guest/reviews') && init?.method === 'POST',
    )
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({
      ledgerEntryId: VISIT.ledgerEntryId,
      rating: 2,
      tags: ['SERVICE'],
      comment: 'Ждали заказ сорок минут',
    })
  })

  it('ОЦЕНЁННЫЙ ВИЗИТ НЕ ПЕРЕСПРАШИВАЕТСЯ, А ОТВЕТЫ ЗАВЕДЕНИЙ ВИДНЫ НА КАРТЕ', async () => {
    stubApi({ '/v1/guest/reviews': () => json({ pending: [], items: [REVIEWED] }) })
    render(<App />)

    await signIn()
    await openNotifications()

    const replies = within(await screen.findByRole('region', { name: t('review.replies') }))
    expect(replies.getByText(REVIEWED.reply)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('review.send') })).not.toBeInTheDocument()
  })

  it('ВИЗИТ УЖЕ ОЦЕНЁН С ДРУГОГО ТЕЛЕФОНА — ГОСТЬ ВИДИТ ОТВЕТ, А НЕ ПОЛОМКУ', async () => {
    stubApi({
      '/v1/guest/reviews': (init) =>
        init?.method === 'POST'
          ? json({ error: { code: 'REVIEW_EXISTS', message: 'Этот визит вы уже оценили' } }, 409)
          : json({ pending: [VISIT], items: [] }),
    })
    render(<App />)

    await signIn()
    const section = await rate()

    expect(await section.findByRole('alert')).toHaveTextContent(t('review.error.exists'))
  })
})

describe('Промо-сертификаты', () => {
  const PROMO_ID = '5c5c5c5c-5c5c-45c5-85c5-5c5c5c5c5c01'

  const promo = (claimed: boolean) => ({
    offerId: PROMO_ID,
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    title: 'Осенний сертификат',
    value: { kind: 'FIXED_OFF', amount: 50_000 },
    validityDays: 30,
    howTo: [],
    claimed,
    endsAt: null as string | null,
    left: null as number | null,
  })

  it('ГОСТЬ ВИДИТ, ЧТО ПОЛУЧИТ, И ЗАБИРАЕТ В ОДНО НАЖАТИЕ', async () => {
    let claimed = false

    stubApi({
      // Сначала «Забрать»: его адрес начинается так же, как адрес списка.
      [`/v1/guest/promo/${PROMO_ID}/claim`]: () => {
        claimed = true
        return json({
          offerId: PROMO_ID,
          code: 'PROMO-7K2M',
          expiresAt: '2026-11-07T00:00:00.000Z',
        })
      },
      '/v1/guest/promo': () => json([promo(claimed)]),
    })
    render(<App />)

    await signIn()

    const section = within(await screen.findByRole('region', { name: t('promo.title') }))
    // По названию «Осенний сертификат» не понять, скидка это или кофе.
    expect(section.getByText('Скидка 500,00 ฿')).toBeInTheDocument()

    fireEvent.click(section.getByRole('button', { name: t('promo.claim') }))

    // Забранное не исчезает, а гаснет: гость видит, что промокод уже у него.
    expect(await section.findByText(t('promo.claimed'))).toBeInTheDocument()
    expect(section.queryByRole('button', { name: t('promo.claim') })).not.toBeInTheDocument()
  })

  it('СРОК И ОСТАТОК ВИДНЫ, ЕСЛИ ОНИ ЕСТЬ: ЧЕСТНАЯ ПРИЧИНА НЕ ОТКЛАДЫВАТЬ', async () => {
    stubApi({
      '/v1/guest/promo': () =>
        json([{ ...promo(false), endsAt: '2026-10-31T16:59:59.999Z', left: 12 }]),
    })
    render(<App />)

    await signIn()

    const section = within(await screen.findByRole('region', { name: t('promo.title') }))
    expect(section.getByText(t('promo.left').replace('{count}', '12'))).toBeInTheDocument()
    expect(
      section.getByText(new RegExp(t('promo.endsAt').replace('{date}', '').trim())),
    ).toBeInTheDocument()
  })

  it('ПРОМО НЕТ — БЛОКА НА КАРТЕ НЕТ', async () => {
    stubApi({ '/v1/guest/promo': () => json([]) })
    render(<App />)

    await signIn()
    await findCard()
    await waitFor(() => {
      expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/guest/promo'))).toBe(true)
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(screen.queryByRole('region', { name: t('promo.title') })).not.toBeInTheDocument()
  })
})

describe('Новости заведений', () => {
  const news = (n: number) => ({
    id: `4b4b4b4b-4b4b-44b4-84b4-4b4b4b4b4b0${String(n)}`,
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    title: `Новость ${String(n)}`,
    body: `Текст новости ${String(n)}`,
    publishedAt: `2026-09-1${String(n)}T08:00:00.000Z`,
  })

  it('ТРИ СВЕЖИЕ НОВОСТИ НА КАРТЕ, ОСТАЛЬНЫЕ — ПО «ПОКАЗАТЬ ВСЕ»', async () => {
    stubApi({ '/v1/guest/news': () => json({ items: [5, 4, 3, 2, 1].map(news) }) })
    render(<App />)

    await signIn()
    await openNotifications()

    const section = within(await screen.findByRole('region', { name: t('news.title') }))
    expect(section.getByText('Новость 5')).toBeInTheDocument()
    expect(section.getByText('Kata Beach Kitchen · 15.09')).toBeInTheDocument()
    expect(section.getByText('Новость 3')).toBeInTheDocument()
    expect(section.queryByText('Новость 2')).not.toBeInTheDocument()

    fireEvent.click(section.getByRole('button', { name: t('news.more') }))

    expect(section.getByText('Новость 1')).toBeInTheDocument()
    expect(section.queryByRole('button', { name: t('news.more') })).not.toBeInTheDocument()
  })

  it('ПОКАЗАННОЕ ОТМЕЧАЕТСЯ УВИДЕННЫМ — ОСТАЛЬНОЕ ТОЛЬКО ПОСЛЕ «ПОКАЗАТЬ ВСЕ»', async () => {
    stubApi({
      '/v1/guest/news': () => json({ items: [5, 4, 3, 2, 1].map(news) }),
      '/v1/guest/news/seen': () => json({ counted: 3 }),
    })
    render(<App />)

    await signIn()
    await openNotifications()

    const section = within(await screen.findByRole('region', { name: t('news.title') }))
    const seen = (): string[][] =>
      fetchCalls()
        .filter(([input]) => pathOf(input).endsWith('/guest/news/seen'))
        .map(
          ([, init]) => (JSON.parse((init as RequestInit).body as string) as { ids: string[] }).ids,
        )

    await waitFor(() => {
      expect(seen()).toEqual([[news(5).id, news(4).id, news(3).id]])
    })

    fireEvent.click(section.getByRole('button', { name: t('news.more') }))

    await waitFor(() => {
      expect(seen()).toEqual([
        [news(5).id, news(4).id, news(3).id],
        [news(2).id, news(1).id],
      ])
    })
  })

  it('НОВОСТЕЙ НЕТ — БЛОКА НА КАРТЕ НЕТ', async () => {
    stubApi()
    render(<App />)

    await signIn()
    await findCard()
    await waitFor(() => {
      expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/guest/news'))).toBe(true)
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(screen.queryByRole('region', { name: t('news.title') })).not.toBeInTheDocument()
  })
})

describe('Переписка с заведением', () => {
  const MESSAGE = {
    id: '5c5c5c5c-5c5c-45c5-85c5-5c5c5c5c5c01',
    author: 'TEAM',
    text: 'Вы забыли у нас зонт',
    kind: null,
    createdAt: '2026-12-25T09:40:00.000Z',
  }
  const THREAD = {
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    stopped: false,
    messages: [MESSAGE],
    hasMore: false,
  }
  const ITEM = {
    tenantId: KATA_ID,
    venue: THREAD.venue,
    lastText: MESSAGE.text,
    lastAuthor: 'TEAM',
    lastMessageAt: MESSAGE.createdAt,
    unread: 1,
  }
  const PATH = `/v1/guest/dialogs/${KATA_ID}`
  const api = (thread: object = THREAD) => ({
    [`${PATH}/read`]: () => json({ ok: true }),
    [`${PATH}/stop`]: () => json({ ok: true }),
    [PATH]: () => json(thread),
    '/v1/guest/dialogs': () => json({ items: [ITEM] }),
  })
  const posts = (tail: string): RequestInit[] =>
    fetchCalls()
      .filter(([input, init]) => pathOf(input).endsWith(tail) && init?.method === 'POST')
      .map(([, init]) => init as RequestInit)
  const bodyOf = (init: RequestInit | undefined): unknown => JSON.parse(init?.body as string)

  const openDialog = async (): Promise<void> => {
    await signIn()
    await openFromProfile('profile.messages')
    fireEvent.click(await screen.findByRole('link', { name: /Вы забыли у нас зонт/ }))
    await screen.findByRole('heading', { name: THREAD.venue })
  }

  it('ГОСТЬ ВИДИТ СООБЩЕНИЕ, ОНО ПРОЧИТАНО; ОТВЕТ УХОДИТ С КЛЮЧОМ, ПОВТОР — С ТЕМ ЖЕ', async () => {
    let attempts = 0
    stubApi({
      [`${PATH}/messages`]: () => {
        attempts += 1
        return attempts === 1
          ? json({ error: { code: 'INTERNAL', message: 'сбой' } }, 500)
          : json(THREAD)
      },
      ...api(),
    })
    render(<App />)
    await openDialog()

    expect(screen.getByText(MESSAGE.text)).toBeInTheDocument()
    await waitFor(() => {
      expect(bodyOf(posts('/read')[0])).toEqual({ upTo: MESSAGE.id })
    })

    const field = screen.getByLabelText(t('dialogs.input'))
    fireEvent.change(field, { target: { value: ' Спасибо ' } })
    fireEvent.click(screen.getByRole('button', { name: t('message.send') }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: t('message.send') }))
    await waitFor(() => {
      expect(field).toHaveValue('')
    })

    const [first, second] = posts('/messages').map(bodyOf) as Array<{ text: string; key: string }>
    expect(first?.text).toBe('Спасибо')
    expect(second?.key).toBe(first?.key)
  })

  it('ОСТАНОВИТЬ МОЖНО В САМОЙ ПЕРЕПИСКЕ', async () => {
    stubApi(api())
    render(<App />)
    await openDialog()

    fireEvent.click(screen.getByRole('button', { name: t('dialogs.stop') }))
    await waitFor(() => {
      expect(posts('/stop').map(bodyOf)).toEqual([{ stopped: true }])
    })
  })

  it('ОСТАНОВЛЕНА — СКАЗАНО, ЧТО ЭТО ЗНАЧИТ, И МОЖНО ВЕРНУТЬ', async () => {
    stubApi(api({ ...THREAD, stopped: true }))
    render(<App />)
    await openDialog()

    expect(screen.getByText(new RegExp(t('dialogs.stopped')))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t('dialogs.resume') }))
    await waitFor(() => {
      expect(posts('/stop').map(bodyOf)).toEqual([{ stopped: false }])
    })
  })
})

describe('Жалоба или предложение', () => {
  const sent = {
    id: '5c5c5c5c-5c5c-45c5-85c5-5c5c5c5c5c01',
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    kind: 'COMPLAINT',
    text: 'Кондиционер не работает',
    reply: null,
    repliedAt: null,
    createdAt: '2026-09-16T09:40:00.000Z',
  }

  it('УХОДИТ ЗАВЕДЕНИЮ, ВЫБРАННОМУ ГОСТЕМ, И ОТКРЫВАЕТ ПЕРЕПИСКУ С НИМ', async () => {
    stubApi({
      '/v1/guest/messages': () => json(sent, 201),
      [`/v1/guest/dialogs/${KATA_ID}`]: () =>
        json({
          tenantId: KATA_ID,
          venue: sent.venue,
          stopped: false,
          hasMore: false,
          messages: [
            {
              id: sent.id,
              author: 'GUEST',
              text: sent.text,
              kind: 'COMPLAINT',
              createdAt: sent.createdAt,
            },
          ],
        }),
    })
    render(<App />)

    await signIn()
    await openFromProfile('profile.messages')

    const section = within(await screen.findByRole('region', { name: t('message.title') }))
    fireEvent.click(section.getByRole('button', { name: t('message.open') }))

    fireEvent.change(section.getByLabelText(t('message.venue')), { target: { value: KATA_ID } })
    fireEvent.change(section.getByLabelText(t('message.text')), { target: { value: sent.text } })
    fireEvent.click(section.getByRole('button', { name: t('message.send') }))

    expect(await screen.findByRole('heading', { name: sent.venue })).toBeInTheDocument()
    const post = fetchCalls().find(
      ([input, init]) => pathOf(input).endsWith('/guest/messages') && init?.method === 'POST',
    )
    expect(JSON.parse((post?.[1] as RequestInit).body as string)).toEqual({
      tenantId: KATA_ID,
      kind: 'COMPLAINT',
      text: sent.text,
    })
  })

  it('ТРИ БЕЗ ОТВЕТА — ГОСТЬ ВИДИТ, ПОЧЕМУ НЕ ОТПРАВИЛОСЬ', async () => {
    stubApi({
      '/v1/guest/messages': () =>
        json({ error: { code: 'MESSAGE_LIMIT_REACHED', message: 'Подождите' } }, 409),
    })
    render(<App />)

    await signIn()
    await openFromProfile('profile.messages')

    const section = within(await screen.findByRole('region', { name: t('message.title') }))
    fireEvent.click(section.getByRole('button', { name: t('message.open') }))
    fireEvent.change(section.getByLabelText(t('message.text')), { target: { value: 'Ещё раз' } })
    fireEvent.click(section.getByRole('button', { name: t('message.send') }))

    expect(await section.findByRole('alert')).toHaveTextContent(t('message.error.limit'))
  })
})

describe('Карта внутри Telegram', () => {
  const INIT_DATA = 'auth_date=1789600000&user=%7B%22id%22%3A42%7D&hash=' + 'a'.repeat(64)

  /** Клиент Telegram сам вставляет этот объект в окно мини-приложения. */
  const openInsideTelegram = (): (() => void) => {
    const ready = vi.fn()
    const expand = vi.fn()
    ;(globalThis as unknown as Record<string, unknown>)['Telegram'] = {
      WebApp: { initData: INIT_DATA, colorScheme: 'dark', ready, expand },
    }

    return () => {
      delete (globalThis as unknown as Record<string, unknown>)['Telegram']
    }
  }

  it('ВХОД БЕЗ ЕДИНОГО НАЖАТИЯ: ПОДПИСЬ ИЗ ОКНА УХОДИТ НА СЕРВЕР, КАРТА ОТКРЫВАЕТСЯ', async () => {
    const close = openInsideTelegram()

    try {
      stubApi({ '/v1/auth/social/telegram/mini-app': () => json(AUTH_RESPONSE) })
      render(<App />)

      expect(await findCard()).toBeInTheDocument()

      const call = fetchCalls().find(([input]) => pathOf(input).endsWith('/telegram/mini-app'))
      expect(call).toBeDefined()
      expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({
        initData: INIT_DATA,
      })
    } finally {
      close()
    }
  })

  it('ОТКРЫТО В ПРЕЖНЕМ БОТЕ — КАРТА РАБОТАЕТ И ЗОВЁТ В НОВОГО, ХВОСТ ССЫЛКИ ЦЕЛ', async () => {
    const close = openInsideTelegram()
    const openTelegramLink = vi.fn()
    const { WebApp } = (globalThis as unknown as { Telegram: { WebApp: Record<string, unknown> } })
      .Telegram
    Object.assign(WebApp, {
      openTelegramLink,
      initDataUnsafe: { start_param: `${KATA_ID}_src_TBR2K7QX` },
    })

    try {
      stubApi({
        '/v1/auth/social/telegram/mini-app': () => json(AUTH_RESPONSE),
        '/v1/auth/social/telegram/moved': () => json({ botUsername: 'new_bot' }),
      })
      render(<App />)

      expect(await findCard()).toBeInTheDocument()
      const section = within(await screen.findByRole('region', { name: t('movedBot.title') }))
      expect(section.getByText(/@new_bot/)).toBeVisible()
      fireEvent.click(section.getByRole('button', { name: t('movedBot.open') }))
      expect(openTelegramLink).toHaveBeenCalledWith(
        `https://t.me/new_bot?start=${KATA_ID}_src_TBR2K7QX`,
      )
    } finally {
      close()
    }
  })

  it('открыто в новом боте или сервер старый — плашки нет', async () => {
    const close = openInsideTelegram()

    try {
      stubApi({
        '/v1/auth/social/telegram/mini-app': () => json(AUTH_RESPONSE),
        '/v1/auth/social/telegram/moved': () => json({ botUsername: null }),
      })
      render(<App />)

      expect(await findCard()).toBeInTheDocument()
      expect(screen.queryByText(t('movedBot.title'))).not.toBeInTheDocument()
    } finally {
      close()
    }
  })

  it('ПОВТОРНЫЙ ЗАХОД: ГОСТЬ УЖЕ ВОШЁЛ — КАРТА, А НЕ ВЕЧНАЯ ЗАСТАВКА', async () => {
    const close = openInsideTelegram()

    try {
      window.localStorage.setItem('positive.guest.refresh', AUTH_RESPONSE.refreshToken)
      window.localStorage.setItem('positive.guest.telegramUser', '42')
      stubApi({ '/v1/auth/otp/refresh': () => json(AUTH_RESPONSE) })
      render(<App />)

      expect(await findCard()).toBeInTheDocument()
      expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/telegram/mini-app'))).toBe(
        false,
      )
    } finally {
      close()
    }
  })

  it('ОТКРЫЛ ДРУГОЙ АККАУНТ TELEGRAM — ВХОДИТ ОН, А НЕ ТОТ, КОГО ПОМНИТ СТРАНИЦА', async () => {
    const close = openInsideTelegram()

    try {
      window.localStorage.setItem('positive.guest.refresh', AUTH_RESPONSE.refreshToken)
      window.localStorage.setItem('positive.guest.telegramUser', '7')
      stubApi({
        '/v1/auth/otp/refresh': () => json(AUTH_RESPONSE),
        '/v1/auth/social/telegram/mini-app': () => json(AUTH_RESPONSE),
      })
      render(<App />)

      expect(await findCard()).toBeInTheDocument()
      expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/telegram/mini-app'))).toBe(
        true,
      )
      expect(window.localStorage.getItem('positive.guest.telegramUser')).toBe('42')
    } finally {
      close()
    }
  })

  it('TELEGRAM НЕ ПРИНЯЛ ПОДПИСЬ — ГОСТЬ ВИДИТ ОБЫЧНЫЙ ВХОД, А НЕ ПУСТОТУ', async () => {
    const close = openInsideTelegram()

    try {
      stubApi({
        '/v1/auth/social/telegram/mini-app': () =>
          json({ error: { code: 'TELEGRAM_INIT_DATA_REJECTED', message: 'нет' } }, 401),
      })
      render(<App />)

      expect(await screen.findByLabelText(t('signin.phone'))).toBeInTheDocument()
    } finally {
      close()
    }
  })
})

describe('QR для другого телефона', () => {
  const bot = { '/v1/auth/social/telegram/bot': () => json({ botUsername: 'positive_bot' }) }
  const logins = (...methods: string[]) => ({ '/v1/guest/logins': () => json({ methods }) })

  it('ДРУЗЬЯ: QR ЗАВЕДЕНИЯ — ДЛЯ TELEGRAM, ПЕРЕКЛЮЧАЕТСЯ НА БРАУЗЕР', async () => {
    stubApi({
      ...bot,
      [`/v1/guest/venues/${KATA_ID}/referral`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          enabled: true,
          code: INVITE_CODE,
          reward: 5_000,
          limit: 10,
          levels: [0, 0, 0],
          invited: 0,
          rewarded: 0,
          earned: 0,
        }),
    })
    render(<App />)
    await signIn()
    await goTab('nav.friends')

    fireEvent.click(await screen.findByRole('button', { name: t('friends.qr') }))

    const sheet = within(await screen.findByRole('dialog'))
    expect(await sheet.findByRole('img', { name: t('phoneQr.altTelegram') })).toBeVisible()
    expect(sheet.getByText(t('phoneQr.inviteTelegramHint'))).toBeVisible()

    fireEvent.click(sheet.getByRole('button', { name: t('phoneQr.toBrowser') }))
    expect(sheet.getByRole('img', { name: t('phoneQr.altBrowser') })).toBeVisible()
  })

  it('ПРОФИЛЬ: TELEGRAM НЕ ПОДКЛЮЧЁН — СНАЧАЛА ПОДКЛЮЧИТЬ, ИНАЧЕ ТАМ БУДЕТ ВТОРАЯ КАРТА', async () => {
    stubApi({
      ...bot,
      ...logins('GOOGLE'),
      '/health': () =>
        json({ ...HEALTH_WITH_PHONE, logins: { google: false, telegram: true, phone: true } }),
    })
    render(<App />)
    await signIn()
    await goTab('nav.profile')

    fireEvent.click(await screen.findByRole('button', { name: t('phoneQr.open') }))

    const sheet = within(await screen.findByRole('dialog'))
    expect(await sheet.findByText(t('phoneQr.linkFirst'))).toBeVisible()
    expect(await sheet.findByRole('button', { name: t('profile.link.telegram') })).toBeVisible()
    expect(sheet.queryByRole('img')).not.toBeInTheDocument()

    // Telegram нет вовсе — QR для браузера всё равно доступен.
    fireEvent.click(sheet.getByRole('button', { name: t('phoneQr.toBrowser') }))
    expect(sheet.getByRole('img', { name: t('phoneQr.altBrowser') })).toBeVisible()
  })

  const SALON_ID = '55555555-5555-4555-8555-555555555555'

  it('ВТОРАЯ КАРТА С БАЛЛАМИ: СНАЧАЛА «100 + 50 = 150», СЛИВАЕТСЯ ТОЛЬКО ПО КНОПКЕ', async () => {
    const offer = {
      state: 'PENDING',
      merge: {
        venues: [
          { tenantId: KATA_ID, venue: 'Kefir', mine: 10_000, theirs: 5_000, total: 15_000 },
          { tenantId: SALON_ID, venue: 'Hey Siri Massage', mine: 0, theirs: 0, total: 0 },
        ],
      },
    }
    const linkBodies: unknown[] = []
    stubApi({
      ...bot,
      '/v1/guest/venue-list': () =>
        json({
          items: [
            {
              tenantId: SALON_ID,
              brandName: 'Hey Siri Massage',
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
              points: 0,
              offer: null,
              visits: { isActive: true, needed: 9, withPoints: false },
            },
          ],
        }),
      '/v1/guest/logins/telegram/start': () =>
        json({
          requestId: '44444444-4444-4444-8444-444444444444',
          claimSecret: 'c'.repeat(48),
          url: 'https://t.me/positive_bot?start=link',
          expiresIn: 300,
          pollAfter: 1,
        }),
      '/v1/guest/logins/telegram': (init) => {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
          merge?: string
        }
        linkBodies.push(body)
        return json(body.merge === 'confirm' ? { state: 'READY' } : offer)
      },
      ...logins('GOOGLE'),
      '/health': () =>
        json({ ...HEALTH_WITH_PHONE, logins: { google: false, telegram: true, phone: true } }),
    })
    render(<App />)
    await signIn()
    await goTab('nav.profile')
    fireEvent.click(await screen.findByRole('button', { name: t('phoneQr.open') }))
    const sheet = within(await screen.findByRole('dialog'))
    fireEvent.click(await sheet.findByRole('button', { name: t('profile.link.telegram') }))

    expect(
      await sheet.findByRole('heading', { name: t('profile.merge.title') }, { timeout: 4_000 }),
    ).toBeVisible()
    expect(sheet.getByText('Kefir')).toBeVisible()
    expect(sheet.getByText('100 + 50 =', { exact: false })).toBeVisible()
    // Салон без баллов: складывать нечего — остаётся имя.
    expect(sheet.getByText('Hey Siri Massage')).toBeVisible()
    expect(sheet.queryByText('0 + 0 =', { exact: false })).not.toBeInTheDocument()
    expect(linkBodies).toEqual([expect.objectContaining({ merge: 'ask' })])

    fireEvent.click(sheet.getByRole('button', { name: t('profile.merge.confirm') }))
    expect(await sheet.findByText(t('profile.merge.done'))).toBeVisible()
    expect(linkBodies.at(-1)).toEqual(expect.objectContaining({ merge: 'confirm' }))
  })

  it('профиль: Telegram подключён — сразу QR', async () => {
    stubApi({ ...bot, ...logins('GOOGLE', 'TELEGRAM') })
    render(<App />)
    await signIn()
    await goTab('nav.profile')

    fireEvent.click(await screen.findByRole('button', { name: t('phoneQr.open') }))

    const sheet = within(await screen.findByRole('dialog'))
    expect(await sheet.findByRole('img', { name: t('phoneQr.altTelegram') })).toBeVisible()
  })
})

describe('Чем открыть карту', () => {
  const PHONE =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36'
  const openInvite = (userAgent?: string): void => {
    if (userAgent !== undefined) {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    }
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&ref=${INVITE_CODE}`)
    stubApi({
      '/v1/auth/social/telegram/bot': () => json({ botUsername: 'positive_bot' }),
      '/v1/app-releases/guest': () =>
        json({ app: 'guest', build: 160, apkUrl: 'https://example.test/positive-guest-160.apk' }),
    })
    render(<App />)
  }

  it('ССЫЛКА ДРУГА НА ANDROID: TELEGRAM, ПРИЛОЖЕНИЕ ИЛИ БРАУЗЕР — ПРИГЛАШЕНИЕ В КАЖДОМ', async () => {
    openInvite(PHONE)

    expect(await screen.findByRole('link', { name: t('open.telegram') })).toHaveAttribute(
      'href',
      `https://t.me/positive_bot?start=${KATA_ID}_ref_${INVITE_CODE}`,
    )
    const app = screen.getByRole('link', { name: t('open.app') })
    expect(app.getAttribute('href')).toContain(`venue=${KATA_ID}&ref=${INVITE_CODE}`)

    fireEvent.click(app)
    expect(screen.getByRole('link', { name: t('open.appDownload') })).toHaveAttribute(
      'href',
      'https://example.test/positive-guest-160.apk',
    )

    fireEvent.click(screen.getByRole('button', { name: t('gate.noTelegram') }))
    expect(await screen.findByLabelText(t('signin.phone'))).toBeVisible()
    expect(window.localStorage.getItem('positive.guest.invite')).toContain(INVITE_CODE)
  })

  it('не Android — приложения не предлагаем', async () => {
    openInvite()

    await screen.findByRole('link', { name: t('open.telegram') })
    expect(screen.queryByRole('link', { name: t('open.app') })).not.toBeInTheDocument()
    expect(fetchCalls().some(([input]) => pathOf(input).includes('app-releases'))).toBe(false)
  })

  it('ССЫЛКА БЛОГЕРА — СРАЗУ ВХОД: ТОКЕН НЕ УХОДИТ В TELEGRAM КАК ИСТОЧНИК', async () => {
    const token = 'A'.repeat(24)
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE)
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&partner=${token}`)
    stubApi({ '/v1/auth/social/telegram/bot': () => json({ botUsername: 'positive_bot' }) })
    render(<App />)

    expect(await screen.findByLabelText(t('signin.phone'))).toBeVisible()
    expect(screen.queryByRole('link', { name: t('open.telegram') })).not.toBeInTheDocument()
    expect(window.localStorage.getItem('positive.guest.invite')).toContain(token)
  })

  it('ЗАВЕДЕНИЕ ДАРИТ БАЛЛЫ — ЕГО ЛИЦО, СУММА И «ЗАБРАТЬ В TELEGRAM»', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&src=TBR2K7QX`)
    stubApi({
      '/v1/auth/social/telegram/bot': () => json({ botUsername: 'positive_bot' }),
      [`/v1/guest/venues/${KATA_ID}/invite-preview`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          inviterName: null,
          welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
          brand: {
            color: '#0a9be8',
            logo: { path: `/venues/${KATA_ID}/brand/logo?v=abc`, edge: 'BLEND' },
            cover: null,
          },
          mode: 'CASHBACK',
          earnRate: 5,
        }),
    })
    render(<App />)

    expect(await screen.findByText(/50/, { selector: '.gate__big' })).toBeVisible()
    expect(screen.getByRole('img', { name: 'Kata Beach Kitchen' })).toHaveAttribute(
      'src',
      `http://localhost:3000/v1/venues/${KATA_ID}/brand/logo?v=abc`,
    )
    expect(await screen.findByRole('link', { name: t('gate.telegram.gift') })).toHaveAttribute(
      'href',
      `https://t.me/positive_bot?start=${KATA_ID}_src_TBR2K7QX`,
    )
  })
})

describe('Карта на телефоне', () => {
  /** Android присылает событие «страницу можно установить»; в jsdom его шлём сами. */
  const offerInstall = (): { prompt: ReturnType<typeof vi.fn> } => {
    const prompt = vi.fn(() => Promise.resolve())
    const event = Object.assign(new Event('beforeinstallprompt'), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    })

    fireEvent(window, event)

    return { prompt }
  }

  it('ANDROID: ПРЕДЛАГАЕМ УСТАНОВКУ И ОТКРЫВАЕМ СИСТЕМНОЕ ОКНО', async () => {
    stubApi()
    render(<App />)

    await signIn()
    await findCard()

    const { prompt } = offerInstall()
    await goTab('nav.profile')

    const section = within(await screen.findByRole('region', { name: t('install.title') }))
    fireEvent.click(section.getByRole('button', { name: t('install.action') }))

    expect(prompt).toHaveBeenCalledOnce()
  })

  it('БРАУЗЕР УСТАНОВКУ НЕ ПРЕДЛАГАЛ — БЛОКА НЕТ', async () => {
    stubApi()
    render(<App />)

    await signIn()
    await findCard()

    expect(screen.queryByRole('region', { name: t('install.title') })).not.toBeInTheDocument()
  })
})

describe('Язык карты (круг 3, Б1)', () => {
  const th = (key: keyof typeof dictionaries.th): string => dictionaries.th[key]
  const en = (key: keyof typeof dictionaries.en): string => dictionaries.en[key]

  const phoneLanguages = (languages: string[]): void => {
    vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages)
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ТАЙСКИЙ ТЕЛЕФОН — ВХОД ПО-ТАЙСКИ; ЧУЖОЙ ЯЗЫК — АНГЛИЙСКИЙ', async () => {
    phoneLanguages(['th-TH'])
    stubApi()
    const { unmount } = render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: th('signin.title') })).toBeVisible()
    unmount()

    phoneLanguages(['de-DE'])
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: en('signin.title') })).toBeVisible()
  })

  it('ПЕРЕКЛЮЧАТЕЛЬ НА ВХОДЕ МЕНЯЕТ ЭКРАН СРАЗУ, ВЫБОР ПЕРЕЖИВАЕТ ПЕРЕЗАГРУЗКУ И УХОДИТ НОВОМУ ГОСТЮ', async () => {
    stubApi()
    const { unmount } = render(<App />)

    fireEvent.click(await screen.findByRole('radio', { name: 'ไทย' }))
    expect(await screen.findByRole('heading', { level: 1, name: th('signin.title') })).toBeVisible()
    expect(window.localStorage.getItem('positive.guest.locale')).toBe('th')
    unmount()

    // Телефон русский, но выбор гостя важнее.
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: th('signin.title') })).toBeVisible()

    fireEvent.change(await screen.findByLabelText(th('signin.phone')), {
      target: { value: '+66812345678' },
    })
    fireEvent.click(screen.getByRole('button', { name: th('signin.getCode') }))
    fireEvent.change(await screen.findByLabelText(th('signin.code')), {
      target: { value: OTP_RESPONSE.devCode },
    })
    fireEvent.click(screen.getByRole('button', { name: th('signin.submit') }))

    await screen.findByRole('button', { name: new RegExp(th('code.open')) })
    const verify = fetchCalls().find(([input]) => pathOf(input).endsWith('/otp/verify'))
    expect(JSON.parse(verify?.[1]?.body as string)).toMatchObject({ locale: 'th' })
  })

  it('«ОФОРМЛЕНИЕ» В ПРОФИЛЕ: ЯЗЫК МЕНЯЕТ ЭКРАН И ФОРМАТ ЧИСЕЛ И СОХРАНЯЕТСЯ В ПРОФИЛЬ', async () => {
    stubApi({
      '/v1/guest/me': (init) =>
        json(
          init?.method === 'PUT'
            ? { ...ME_RESPONSE, ...(JSON.parse(init.body as string) as object) }
            : ME_RESPONSE,
        ),
    })
    render(<App />)
    await signIn()
    await findCard()
    await goTab('nav.profile')

    fireEvent.click(await screen.findByRole('radio', { name: 'EN' }))
    fireEvent.click(await screen.findByRole('link', { name: en('nav.home') }))

    expect(await screen.findByRole('button', { name: new RegExp(en('code.open')) })).toBeVisible()
    // Числа — в формате языка: «301.75 points = ฿301.75», а не «301,75 ฿».
    const kata = within(screen.getByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(kata.getByText('301.75')).toBeVisible()
    expect(kata.getByText('= ฿301.75 off')).toBeVisible()
    await waitFor(() => {
      const put = fetchCalls().find(
        ([input, init]) => pathOf(input) === '/v1/guest/me' && init?.method === 'PUT',
      )
      expect(JSON.parse(put?.[1]?.body as string)).toEqual({ displayName: null, locale: 'en' })
    })
  })

  it('«О СЕБЕ» → ไทย → СОХРАНИТЬ: ЭКРАН СТАНОВИТСЯ ТАЙСКИМ', async () => {
    stubApi({
      '/v1/guest/me': (init) =>
        json(
          init?.method === 'PUT'
            ? { ...ME_RESPONSE, ...(JSON.parse(init.body as string) as object) }
            : ME_RESPONSE,
        ),
    })
    render(<App />)
    await signIn()
    await goTab('nav.profile')

    fireEvent.click(await screen.findByRole('button', { name: t('profile.show') }))
    fireEvent.change(await screen.findByRole('combobox', { name: t('profile.language') }), {
      target: { value: 'th' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('profile.save') }))
    fireEvent.click(await screen.findByRole('link', { name: th('nav.home') }))

    expect(await screen.findByRole('button', { name: new RegExp(th('code.open')) })).toBeVisible()
    expect(window.localStorage.getItem('positive.guest.locale')).toBe('th')
  })
})

describe('Ссылка друга до входа (круг 3, В1)', () => {
  it('ДРУГ ВИДИТ, КУДА И КТО ЗОВЁТ И ЧТО ПОЛУЧИТ САМ — И ТО ЖЕ ПОСЛЕ ВХОДА', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&ref=${INVITE_CODE}`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/invite-preview`]: () =>
        json({
          tenantId: KATA_ID,
          brandName: 'Kata Beach Kitchen',
          inviterName: 'Somchai K.',
          welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
        }),
      [`/v1/guest/venues/${KATA_ID}/referral/accept`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', joined: true }),
    })
    render(<App />)

    // Сервер старше страницы: вывески и ставки в ответе нет — экран всё равно собирается.
    const welcome = t('invite.welcome.purchase').replace('{amount}', '50 баллов')
    expect(
      await screen.findByText(
        t('gate.lead.invited')
          .replace('{name}', 'Somchai K.')
          .replace('{venue}', 'Kata Beach Kitchen'),
      ),
    ).toBeVisible()
    expect(screen.getByText(t('gate.gift.purchase'))).toBeVisible()
    const asked = fetchCalls().find(([input]) => pathOf(input).includes('/invite-preview'))
    expect(asked && pathOf(asked[0])).toBe(
      `/v1/guest/venues/${KATA_ID}/invite-preview?detail=1&ref=${INVITE_CODE}`,
    )

    await signIn()

    const claim = await screen.findByRole('status', { name: t('invite.claim.label') })
    await waitFor(() => {
      expect(within(claim).getByText(welcome)).toBeVisible()
    })
  })
})

describe('Плашка «Доступна новая версия» (приложение для Android)', () => {
  const APK_URL =
    'https://github.com/artdanon-sketch/positive-loyalty/releases/download/android-guest/positive-guest.apk'
  const askedRelease = (): boolean =>
    fetchCalls().some(([input]) => pathOf(input) === '/v1/app-releases/guest')
  const release = (buildNumber: number) => ({
    '/v1/app-releases/guest': () => json({ app: 'guest', build: buildNumber, apkUrl: APK_URL }),
  })

  it('на сервере сборка новее — плашка со ссылкой на APK; «Позже» прячет до следующей', async () => {
    build.installed = 10
    stubApi(release(11))
    render(<App />)

    const banner = await screen.findByText(t('update.install'))
    expect(screen.getByRole('link', { name: t('update.download') })).toHaveAttribute(
      'href',
      APK_URL,
    )

    fireEvent.click(screen.getByRole('button', { name: t('update.later') }))

    expect(banner).not.toBeInTheDocument()
    expect(window.localStorage.getItem('positive.guest.update.dismissed')).toBe('11')
  })

  it('отложенная сборка не возвращается после перезапуска', async () => {
    build.installed = 10
    window.localStorage.setItem('positive.guest.update.dismissed', '11')
    stubApi(release(11))
    render(<App />)

    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
    await waitFor(() => {
      expect(askedRelease()).toBe(true)
    })
    expect(screen.queryByText(t('update.install'))).not.toBeInTheDocument()
  })

  it('стоит та же сборка — плашки нет', async () => {
    build.installed = 11
    stubApi(release(11))
    render(<App />)

    await waitFor(() => {
      expect(askedRelease()).toBe(true)
    })
    expect(screen.queryByText(t('update.install'))).not.toBeInTheDocument()
  })

  it('сборку не публиковали или нет сети — молчит', async () => {
    build.installed = 10
    stubApi({
      '/v1/app-releases/guest': () =>
        json({ error: { code: 'RELEASE_NOT_FOUND', message: 'нет' } }, 404),
    })
    render(<App />)

    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
    await waitFor(() => {
      expect(askedRelease()).toBe(true)
    })
    expect(screen.queryByText(t('update.install'))).not.toBeInTheDocument()
  })

  it('в вебе не спрашивает сервер и не показывается никогда', async () => {
    stubApi(release(11))
    render(<App />)

    await screen.findByRole('heading', { level: 1, name: t('signin.title') })
    expect(fetchCalls().some(([input]) => pathOf(input).includes('/app-releases'))).toBe(false)
    expect(screen.queryByText(t('update.install'))).not.toBeInTheDocument()
  })
  it('НОВЫЕ ЭКРАНЫ СТАВЯТСЯ ОДНОЙ КНОПКОЙ, БЕЗ APK; НЕ СКАЧАЛОСЬ — МОЖНО ПОВТОРИТЬ', async () => {
    build.installed = 10
    const web = {
      app: 'guest',
      build: 11,
      shell: 1,
      sha256: 'a'.repeat(64),
      signature: 'ab'.repeat(256),
      url: 'https://example.test/positive-guest-web-11.zip',
    }
    const live = {
      state: vi.fn(() => Promise.resolve({ shell: 1, failedBuild: 0 })),
      ready: vi.fn(() => Promise.resolve()),
      update: vi
        .fn<(release: unknown) => Promise<void>>()
        .mockRejectedValueOnce(new Error('NETWORK'))
        // Удалось — страницу сменит оболочка, обещание можно не завершать.
        .mockReturnValueOnce(new Promise(() => undefined)),
    }
    vi.stubGlobal('Capacitor', {
      isPluginAvailable: (name: string) => name === 'LiveUpdate',
      Plugins: { LiveUpdate: live },
    })
    stubApi({ '/v1/app-releases/guest/web': () => json(web) })
    render(<App />)

    const action = await screen.findByRole('button', { name: t('update.action') })
    expect(screen.getByText(t('update.ready'))).toBeVisible()
    expect(live.ready).toHaveBeenCalledWith({ build: 10 })

    fireEvent.click(action)
    expect(await screen.findByText(t('update.failed'))).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: t('update.action') }))
    expect(await screen.findByRole('button', { name: t('update.loading') })).toBeDisabled()
    expect(live.update).toHaveBeenLastCalledWith(web)
  })
})

describe('Заведения: вступить из приложения', () => {
  const KEFIR_ID = '55555555-5555-4555-8555-555555555555'

  const DIRECTORY = {
    items: [
      {
        tenantId: KEFIR_ID,
        brandName: 'Kefir',
        address: 'Раваи, Пхукет',
        mode: 'CASHBACK',
        earnRate: 5,
        welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
        joined: false,
      },
      {
        tenantId: KATA_ID,
        brandName: 'Kata Beach Kitchen',
        address: null,
        mode: 'DISCOUNT',
        earnRate: 7,
        welcome: null,
        joined: true,
      },
    ],
  }

  const KEFIR_MEMBERSHIP = {
    tenantId: KEFIR_ID,
    brandName: 'Kefir',
    points: 0,
    visitsTotal: 0,
    lastVisitAt: null,
    isControlGroup: false,
    tier: null,
    nextTier: null,
    inviteReward: null,
  }

  /** Войти и открыть «Заведения» чипом «+ Заведения» над картой. */
  const openVenues = async (): Promise<void> => {
    await signIn()
    await findCard()
    const chips = within(screen.getByRole('navigation', { name: t('card.venues.switch') }))
    fireEvent.click(chips.getByRole('link', { name: t('venues.add') }))
    await screen.findByRole('heading', { level: 1, name: t('venues.title') })
  }

  it('ВСТУПИЛ ИЗ СПИСКА — ЗАВЕДЕНИЕ В ЧИПАХ И ВЫБРАНО', async () => {
    let joined = false
    stubApi({
      [`/v1/guest/venues/${KEFIR_ID}/join`]: () => {
        joined = true
        return json({ tenantId: KEFIR_ID, brandName: 'Kefir', joined: true })
      },
      '/v1/guest/venues': () => json(DIRECTORY),
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_WITHOUT_VOUCHERS,
          memberships: joined
            ? [...WALLET_WITHOUT_VOUCHERS.memberships, KEFIR_MEMBERSHIP]
            : WALLET_WITHOUT_VOUCHERS.memberships,
        }),
    })
    render(<App />)
    await openVenues()

    // Сервер старше карты: /guest/venue-list не знает — список всё равно есть.
    const row = within(await screen.findByRole('region', { name: 'Kefir' }))
    expect(row.getByText(/^50\s฿ за первую покупку · 5% баллами$/)).toBeInTheDocument()

    // Уже участник — не «Вступить», а пометка «ваше».
    const kata = within(screen.getByRole('region', { name: 'Kata Beach Kitchen' }))
    expect(kata.getByText(`✓ ${t('venues.mine.mark')}`)).toBeInTheDocument()
    expect(kata.getByText('Скидка 7% сразу на чек')).toBeInTheDocument()
    expect(kata.queryByRole('button', { name: /Вступить/ })).not.toBeInTheDocument()

    fireEvent.click(row.getByRole('button', { name: `${t('venues.join')}: Kefir` }))
    const kefir = within(await screen.findByRole('dialog', { name: 'Kefir' }))
    expect(kefir.getByText('Раваи, Пхукет')).toBeInTheDocument()
    // До нажатия гость знает, что заведение увидит: в этой карте — только телефон.
    expect(kefir.getByText(t('venues.consent.phone'))).toBeInTheDocument()
    fireEvent.click(kefir.getByRole('button', { name: t('venues.join') }))

    // Вернулись на карту, и она открыта на Kefir.
    const chips = within(await screen.findByRole('navigation', { name: t('card.venues.switch') }))
    expect(chips.getByRole('button', { name: /Kefir/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: 'Kefir' })).toBeInTheDocument()

    // Лист был шагом в истории: под картой не осталось ни его, ни «Заведений».
    expect(window.location.pathname).toBe('/')
    expect((window.history.state as { usr?: unknown }).usr ?? null).toBeNull()

    const call = fetchCalls().find(([input]) => pathOf(input).endsWith(`${KEFIR_ID}/join`))
    // Без кода источника: сервер пишет «из каталога» и сам проверяет согласие заведения.
    expect(JSON.parse(call?.[1]?.body as string)).toEqual({})
  })

  it('своё заведение открывает карту этого заведения', async () => {
    stubApi({ '/v1/guest/venues': () => json(DIRECTORY) })
    render(<App />)
    await openVenues()

    const kata = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    fireEvent.click(kata.getByRole('button', { name: 'Kata Beach Kitchen' }))

    await findCard()
    expect(window.localStorage.getItem('positive.guest.venue')).toBe(KATA_ID)
  })

  it('С ВКЛАДКИ «ЗАВЕДЕНИЯ» КАРТА ОСТАЁТСЯ В ПРИЛОЖЕНИИ (ревью, находка 1)', async () => {
    stubApi({ '/v1/guest/venues': () => json(DIRECTORY) })
    render(<App />)
    await signIn()
    // Вкладки меняют запись истории (replace): шаг назад отсюда увёл бы за приложение.
    await goTab('nav.venues')

    const kata = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
    fireEvent.click(kata.getByRole('button', { name: 'Kata Beach Kitchen' }))

    await findCard()
    expect(window.location.pathname).toBe('/')
  })

  it('«НОВЫЕ ЗАВЕДЕНИЯ»: БЕЗ БАЛЛОВ, С ОДНОЙ КАРТОЧКОЙ ПОСЕЩЕНИЙ — БЕЗ «0% БАЛЛАМИ»', async () => {
    const [kefir] = DIRECTORY.items
    stubApi({
      '/v1/guest/venues': () =>
        json({
          items: [
            { ...kefir, brandName: 'Салон', earnRate: 0, welcome: null },
            { ...kefir, tenantId: crypto.randomUUID(), brandName: 'Пекарня', welcome: null },
          ],
        }),
    })
    render(<App />)
    await signIn()
    await findCard()

    const strip = within(await screen.findByRole('region', { name: t('home.newVenues') }))
    expect(strip.getByRole('link', { name: 'Салон' })).toBeInTheDocument()
    expect(strip.getByRole('link', { name: /Пекарня.*5% баллами/ })).toBeInTheDocument()
    expect(strip.queryByText(/^0%/)).not.toBeInTheDocument()
  })

  it('НОВЫЙ ГОСТЬ БЕЗ ЗАВЕДЕНИЙ: ПУСТАЯ КАРТА ВЕДЁТ В СПИСОК; ПУСТОЙ СПИСОК — ПОДСКАЗКА', async () => {
    stubApi({
      '/v1/guest/wallet': () => json({ totalPoints: 0, memberships: [], vouchers: [] }),
      '/v1/guest/venues': () => json({ items: [] }),
    })
    render(<App />)
    await signIn()

    fireEvent.click(await screen.findByRole('link', { name: t('card.empty.choose') }))

    expect(await screen.findByText(t('venues.empty.title'))).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: t('venues.title') })).toBeInTheDocument()
  })

  it('СИСТЕМНОЕ «НАЗАД» ЗАКРЫВАЕТ ЛИСТ ЗАВЕДЕНИЯ, А НЕ ПРИЛОЖЕНИЕ; ФОКУС — НА СТРОКУ', async () => {
    stubApi({ '/v1/guest/venues': () => json(DIRECTORY) })
    render(<App />)
    await openVenues()

    fireEvent.click(await screen.findByRole('button', { name: 'Kefir' }))
    await screen.findByRole('dialog', { name: 'Kefir' })
    act(() => {
      window.history.back()
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('heading', { level: 1, name: t('venues.title') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kefir' })).toHaveFocus()
  })

  it('ВОШЁЛ ЧЕРЕЗ TELEGRAM, ТЕЛЕФОНА НЕТ — НЕ ПИШЕМ, ЧТО ЗАВЕДЕНИЕ ЕГО УВИДИТ', async () => {
    stubApi({
      '/v1/guest/me': () => json({ ...ME_RESPONSE, displayName: 'Анна', phoneMasked: null }),
      '/v1/guest/venues': () => json(DIRECTORY),
    })
    render(<App />)
    await openVenues()
    fireEvent.click(await screen.findByRole('button', { name: 'Kefir' }))

    expect(await screen.findByText(t('venues.consent.name'))).toBeInTheDocument()
  })

  it('ЗАКРЫЛ ЛИСТ, ПОКА ВСТУПАЛ, — КАРТА ВСЁ РАВНО ОТКРЫВАЕТСЯ', async () => {
    let release = (): void => undefined
    stubApi({ '/v1/guest/venues': () => json(DIRECTORY) })
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, init) =>
      pathOf(input).endsWith(`${KEFIR_ID}/join`)
        ? new Promise((resolve) => {
            release = () => {
              resolve(json({ tenantId: KEFIR_ID, brandName: 'Kefir', joined: true }))
            }
          })
        : answer(input, init),
    )
    render(<App />)
    await openVenues()
    fireEvent.click(await screen.findByRole('button', { name: 'Kefir' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Kefir' }))
    fireEvent.click(sheet.getByRole('button', { name: t('venues.join') }))
    await sheet.findByRole('button', { name: t('venues.joining') })
    fireEvent.click(sheet.getByRole('button', { name: t('venues.notNow') }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    act(release)

    await findCard()
    expect(window.localStorage.getItem('positive.guest.venue')).toBe(KEFIR_ID)
  })

  it('отказ сервера при вступлении — текст на карточке, кнопка снова доступна', async () => {
    stubApi({
      [`/v1/guest/venues/${KEFIR_ID}/join`]: () =>
        json(
          { error: { code: 'VENUE_NOT_LISTED', message: 'Заведение не принимает гостей' } },
          404,
        ),
      '/v1/guest/venues': () => json(DIRECTORY),
    })
    render(<App />)
    await openVenues()

    fireEvent.click(await screen.findByRole('button', { name: 'Kefir' }))
    const kefir = within(await screen.findByRole('dialog', { name: 'Kefir' }))
    fireEvent.click(kefir.getByRole('button', { name: t('venues.join') }))

    expect(await kefir.findByRole('alert')).toHaveTextContent('Заведение не принимает гостей')
    expect(kefir.getByRole('button', { name: t('venues.join') })).toBeEnabled()
  })

  it('ошибка загрузки списка — можно повторить', async () => {
    let fail = true
    stubApi({
      '/v1/guest/venues': () =>
        fail
          ? json({ error: { code: 'INTERNAL', message: 'Сервер недоступен' } }, 500)
          : json(DIRECTORY),
    })
    render(<App />)
    await openVenues()

    // Запрос повторяется один раз сам (query-provider) — ошибка появляется после него.
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      t('trouble.server.title'),
    )
    fail = false
    fireEvent.click(screen.getByRole('button', { name: t('trouble.server.action') }))
    expect(await screen.findByRole('region', { name: 'Kefir' })).toBeInTheDocument()
  })

  describe('рядом и акции', () => {
    const listed = (id: string, brandName: string, more: object): object => ({
      tenantId: id,
      brandName,
      brand: { color: null, logo: null, cover: null },
      vertical: 'RESTAURANT',
      category: null,
      address: null,
      point: null,
      mode: 'CASHBACK',
      earnRate: 5,
      welcome: null,
      orderUrl: null,
      rating: null,
      points: null,
      offer: null,
      ...more,
    })
    const LIST = {
      items: [
        listed(KATA_ID, 'Kata Beach Kitchen', {
          point: { lat: 7.9533, lng: 98.2909 },
          points: 24_000,
          rating: { average: 4.9, count: 12 },
          category: 'THAI',
        }),
        listed(KEFIR_ID, 'Kefir', {
          point: { lat: 7.9928, lng: 98.2936 },
          category: 'RUSSIAN',
          offer: { title: { ru: 'Завтраки −15%' }, until: '11:00' },
        }),
      ],
    }
    const names = (): (string | null)[] =>
      screen
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.querySelector('button')!.textContent)
    const locate = (act: (ok: PositionCallback, fail: PositionErrorCallback) => void): void => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: vi.fn(act) },
      })
    }
    const press = (key: Parameters<typeof t>[0]): void => {
      fireEvent.click(screen.getByRole('button', { name: t(key) }))
    }

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'geolocation')
    })

    it('ТЕЛЕФОН СПРАШИВАЕМ ПО НАЖАТИЮ И ПОСЛЕ ОБЪЯСНЕНИЯ; ГДЕ ГОСТЬ — В ЗАПРОСЫ НЕ ПОПАДАЕТ', async () => {
      locate((ok) => {
        ok({ coords: { latitude: 7.9924, longitude: 98.2933 } } as GeolocationPosition)
      })
      stubApi({ '/v1/guest/venue-list': () => json(LIST) })
      render(<App />)
      await openVenues()

      const kata = within(await screen.findByRole('region', { name: 'Kata Beach Kitchen' }))
      expect(kata.getByText('★ 4,9')).toBeInTheDocument()
      expect(kata.getByText('240 баллов')).toBeInTheDocument()
      expect(names()).toEqual(['Kata Beach Kitchen', 'Kefir'])
      expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled()

      press('venues.near.show')
      expect(await screen.findByText(t('venues.near.why'))).toBeInTheDocument()
      expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      press('venues.near.yes')

      expect(await screen.findByText(/^50\sм$/)).toBeInTheDocument()
      expect(names()).toEqual(['Kefir', 'Kata Beach Kitchen'])
      expect(JSON.stringify(fetchCalls())).not.toMatch(/7\.9924|98\.2933/)
      expect(JSON.stringify({ ...window.localStorage })).not.toContain('7.9924')

      // Ещё раз — обратно: «Мои» и «Новые для вас».
      press('venues.near.on')
      expect(await screen.findByRole('heading', { name: t('venues.mine') })).toBeInTheDocument()
    })

    it('отказал — список прежний и подсказка, где разрешить', async () => {
      locate((_ok, fail) => {
        fail({ code: 1 } as GeolocationPositionError)
      })
      stubApi({ '/v1/guest/venue-list': () => json(LIST) })
      render(<App />)
      await openVenues()
      await screen.findByRole('region', { name: 'Kefir' })
      press('venues.near.show')
      await screen.findByText(t('venues.near.why'))
      press('venues.near.yes')

      expect(await screen.findByText(t('venues.near.denied'))).toBeInTheDocument()
      expect(names()).toEqual(['Kata Beach Kitchen', 'Kefir'])
    })

    it('«Сейчас есть акция» и категории оставляют только подходящие', async () => {
      stubApi({ '/v1/guest/venue-list': () => json(LIST) })
      render(<App />)
      await openVenues()
      expect(await screen.findByText('Завтраки −15% · до 11:00')).toBeInTheDocument()
      press('venues.offers')
      expect(names()).toEqual(['Kefir'])
      press('venues.offers')
      press('venues.chip.thai')
      expect(names()).toEqual(['Kata Beach Kitchen'])
    })

    it('без точек и акций этих кнопок нет', async () => {
      locate(() => undefined)
      stubApi({
        '/v1/guest/venue-list': () => json({ items: [listed(KEFIR_ID, 'Kefir', {})] }),
      })
      render(<App />)
      await openVenues()
      await screen.findByRole('region', { name: 'Kefir' })
      expect(screen.queryByRole('button', { name: t('venues.offers') })).toBeNull()
      expect(screen.queryByRole('button', { name: t('venues.near.show') })).toBeNull()
    })
  })
})

describe('«Заказать» и «От соседей»', () => {
  const SABAI_ID = '44444444-4444-4444-8444-444444444444'

  const ORDER = {
    id: 'order-412',
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    orderUrl: 'https://kata.example/order',
    number: 412,
    status: 'PICK_PAY',
    needsReply: false,
    paid: false,
    total: 69000,
    items: [{ name: 'Борщ', qty: 2 }],
    service: 'DELIVERY',
    prepMinutes: 30,
    placedAt: new Date().toISOString(),
    dueAt: null,
  }
  const DONE_ORDER = { ...ORDER, id: 'order-398', number: 398, status: 'DONE', paid: true }

  /** Кошелёк нового API (`?detail=1`): адрес заказа у Kata и подарок соседа от Sabai. */
  const WALLET_DETAIL = {
    ...WALLET_RESPONSE,
    memberships: WALLET_RESPONSE.memberships.map((membership) => ({
      ...membership,
      orderUrl: membership.tenantId === KATA_ID ? 'https://kata.example/order' : null,
    })),
    vouchers: [
      {
        ...WALLET_RESPONSE.vouchers[1],
        tenantId: SABAI_ID,
        venue: 'Sabai Thai Massage',
        title: 'Массаж стоп в подарок',
        code: 'SABAI-FEET',
        expiresInDays: 6,
        howTo: ['Покажите код администратору'],
        partner: true,
      },
    ],
  }

  it('карта: «Заказать на сайте» открывает сайт заведения, «От соседей» — кто дарит и что', async () => {
    stubApi({ '/v1/guest/wallet': () => json(WALLET_DETAIL) })
    render(<App />)
    await signIn()
    await findCard()

    const order = await screen.findByRole('link', { name: t('order.action') })
    expect(order).toHaveAttribute('href', 'https://kata.example/order')
    expect(order).toHaveAttribute('target', '_blank')
    // Сайту не уходит, откуда пришли; данных гостя в адресе нет.
    expect(order).toHaveAttribute('rel', 'noopener noreferrer')

    const neighbours = within(screen.getByRole('region', { name: t('neighbours.title') }))
    expect(
      neighbours.getByText(t('neighbours.gives').replace('{venue}', 'Sabai Thai Massage')),
    ).toBeInTheDocument()
    expect(neighbours.getByText('Массаж стоп в подарок')).toBeInTheDocument()
    expect(neighbours.getByText('Покажите код администратору')).toBeInTheDocument()

    // Кошелёк спрошен с detail=1 — без него новый API отдал бы прежний ответ.
    expect(
      fetchCalls().some(
        ([input]) =>
          pathOf(input) ===
          '/v1/guest/wallet?detail=2&partner=1&offers=1&shared=1&intent=1&visits=1',
      ),
    ).toBe(true)
  })

  it('«КОПЛЮ / ТРАЧУ»: выбор уходит на сервер, а не сохранился — кнопка вернулась и сказано почему', async () => {
    let saved: string | null = null
    let broken = false
    stubApi({
      '/v1/guest/wallet': () => json({ ...WALLET_DETAIL, pointsIntent: saved }),
      '/v1/guest/me/points-intent': (init) => {
        if (broken) {
          return json({ error: { code: 'INTERNAL', message: 'x' } }, 500)
        }
        saved = (JSON.parse(init?.body as string) as { intent: string }).intent
        return json({ intent: saved })
      },
    })
    render(<App />)
    await signIn()
    await findCard()
    // На главной вопроса нет — только у кода (владелец 26.12.2026).
    expect(screen.queryByRole('button', { name: t('choice.spend') })).toBeNull()
    await openQuestion()

    const save = await screen.findByRole('button', { name: t('choice.save') })
    const spend = screen.getByRole('button', { name: t('choice.spend') })
    // Не выбирал — код закрыт, и за гостя ничего не подсвечено.
    expect(save).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('img', { name: t('card.qr.alt') })).toBeNull()
    expect(screen.queryByLabelText(t('card.qr.code'))).toHaveAttribute('aria-hidden', 'true')

    fireEvent.click(spend)
    await waitFor(() => {
      expect(saved).toBe('SPEND')
    })
    // Выбрал — код открылся, стрелка ушла; кассир его ещё не читал — подсказки об этом нет.
    expect(await screen.findByRole('img', { name: t('card.qr.alt') })).toBeInTheDocument()
    expect(screen.queryByText(t('choice.first'))).toBeNull()
    expect(screen.queryByText(new RegExp(t('choice.scanned').replace('?', '\\?')))).toBeNull()
    // Повторное нажатие тоже уходит: выбор действует час, и гость его продлевает.
    saved = null
    fireEvent.click(spend)
    await waitFor(() => {
      expect(saved).toBe('SPEND')
    })
    expect(spend).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(new RegExp(t('choice.spendHint')))).toBeInTheDocument()

    // Касса могла прочесть код раньше ответа — подсказываем сказать словами.
    expect(
      await screen.findByText(new RegExp(t('choice.scanned').replace('?', '\\?'))),
    ).toBeVisible()

    broken = true
    fireEvent.click(save)
    expect(await screen.findByText(t('choice.failed'))).toBeInTheDocument()
    expect(spend).toHaveAttribute('aria-pressed', 'true')
  })

  it('«КОПЛЮ / ТРАЧУ»: два нажатия подряд без связи — на карте то, что знает сервер, а не первое из них', async () => {
    let sent = 0
    const fail: Array<() => void> = []
    stubApi({
      '/v1/guest/wallet': () => json({ ...WALLET_DETAIL, pointsIntent: null }),
      '/v1/guest/me/points-intent': async () => {
        sent += 1
        await new Promise<void>((resolve) => fail.push(resolve))
        return json({ error: { code: 'INTERNAL', message: 'x' } }, 500)
      },
    })
    render(<App />)
    await signIn()
    await findCard()
    // На главной вопроса нет — только у кода (владелец 26.12.2026).
    expect(screen.queryByRole('button', { name: t('choice.spend') })).toBeNull()
    await openQuestion()

    const save = await screen.findByRole('button', { name: t('choice.save') })
    const spend = screen.getByRole('button', { name: t('choice.spend') })
    fireEvent.click(spend)
    await waitFor(() => {
      expect(spend).toHaveAttribute('aria-pressed', 'true')
    })
    fireEvent.click(save)
    await waitFor(() => {
      expect(save).toHaveAttribute('aria-pressed', 'true')
    })
    fail[0]?.()
    await waitFor(() => {
      expect(sent).toBe(2)
    })
    // Первое не дошло, но на карте — второе: его ещё ждём.
    expect(save).toHaveAttribute('aria-pressed', 'true')
    fail[1]?.()
    expect(await screen.findByText(t('choice.failed'))).toBeInTheDocument()
    expect(save).toHaveAttribute('aria-pressed', 'true')
    // Не сохранилось — код всё равно открыт: без него гостя на кассе не найдут.
    expect(screen.getByRole('img', { name: t('card.qr.alt') })).toBeInTheDocument()
  })

  it('КОНТРОЛЬНАЯ ГРУППА: тратить можно, а начисления не обещаем', async () => {
    const [first, ...rest] = WALLET_DETAIL.memberships
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_DETAIL,
          memberships: [{ ...first, isControlGroup: true }, ...rest],
          pointsIntent: null,
        }),
      '/v1/guest/me/points-intent': () => json({ intent: 'SAVE' }),
    })
    render(<App />)
    await signIn()
    await openQuestion()

    fireEvent.click(screen.getByRole('button', { name: t('choice.save') }))
    expect(await screen.findByText(t('choice.keepHint'))).toBeInTheDocument()
    expect(screen.queryByText(t('choice.saveHint'))).toBeNull()
    expect(screen.getByRole('button', { name: t('choice.spend') })).toBeInTheDocument()
  })

  const payment = (id: string, over: object = {}): object => ({
    id: `${id.repeat(8)}-0000-4000-8000-000000000000`,
    at: '2026-12-26T05:00:00.000Z',
    tenantId: KATA_ID,
    venue: 'Kata Beach Kitchen',
    type: 'REDEEM',
    kind: 'POINTS_PAYMENT',
    note: null,
    points: -12_000,
    basisAmount: 54_000,
    balanceAfter: 1_000,
    ...over,
  })

  it('КАССА СПИСАЛА БАЛЛЫ — ГОСТЬ ВИДИТ СКИДКУ ОДИН РАЗ, А СТАРЫЕ ОПЛАТЫ И ПОДАРКИ — НЕТ', async () => {
    let items = [payment('1')]
    stubApi({
      '/v1/guest/wallet': () => json({ ...WALLET_DETAIL, pointsIntent: 'SPEND' }),
      '/v1/guest/history': () => json({ items, hasMore: false }),
    })
    render(<App />)
    await signIn()
    // Выбор этого визита в силе — код открыт сразу.
    await openCode()
    await waitFor(() => {
      expect(window.localStorage.getItem('positive.guest.discountWatch')).toContain('11111111')
    })
    expect(screen.queryByRole('dialog', { name: t('discount.title') })).toBeNull()

    const refocus = (): void => {
      fireEvent(window, new Event('visibilitychange'))
    }
    // Подарок за баллы — не скидка с чека.
    items = [payment('2', { kind: 'GIFT_FOR_POINTS' }), payment('1')]
    refocus()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog', { name: t('discount.title') })).toBeNull()

    items = [payment('3'), ...items]
    refocus()
    const moment = within(await screen.findByRole('dialog', { name: t('discount.title') }))
    expect(moment.getByText(/−120\s฿/)).toBeInTheDocument()
    expect(moment.getByText(/Kata Beach Kitchen · чек 540\s฿/)).toBeInTheDocument()
    // Лист с кодом закрылся сам, фокус — на поздравлении.
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('code.title') })).toBeNull()
    })
    const done = moment.getByRole('button', { name: t('discount.done') })
    await waitFor(() => {
      expect(done).toHaveFocus()
    })

    fireEvent.click(done)
    expect(screen.queryByRole('dialog', { name: t('discount.title') })).toBeNull()
    // Следующий показ кода ту же скидку не повторяет.
    await openCode()
    await waitFor(() => {
      expect(window.localStorage.getItem('positive.guest.discountWatch')).toContain('33333333')
    })
    expect(screen.queryByRole('dialog', { name: t('discount.title') })).toBeNull()
  })

  it('СКИДКА ДРУГОГО ГОСТЯ НА ЭТОМ ТЕЛЕФОНЕ — НЕ ПОЗДРАВЛЯЕМ', async () => {
    window.localStorage.setItem(
      'positive.guest.discountWatch',
      JSON.stringify({ id: 'x', owner: 'другой', shownAt: Date.now(), seen: [] }),
    )
    stubApi({ '/v1/guest/history': () => json({ items: [payment('4')], hasMore: false }) })
    render(<App />)
    await signIn()
    await findCard()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog', { name: t('discount.title') })).toBeNull()
  })

  it('«Коплю / Трачу» нет, если сервер старше карты', async () => {
    stubApi({ '/v1/guest/wallet': () => json(WALLET_DETAIL) })
    render(<App />)
    await signIn()
    await openCode()

    expect(screen.queryByRole('button', { name: t('choice.spend') })).toBeNull()
  })

  const noQuestion = async (wallet: unknown, page?: unknown): Promise<void> => {
    stubApi({
      '/v1/guest/wallet': () => json(wallet),
      ...(page === undefined ? {} : { [`/v1/guest/venues/${KATA_ID}/page`]: () => json(page) }),
    })
    render(<App />)
    await signIn()
    // QR есть всегда, вопрос — только когда есть из чего выбирать.
    await openCode()
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: t('choice.spend') })).toBeNull()
    })
  }

  it('«КОПЛЮ / ТРАЧУ» НЕ СПРАШИВАЕМ: баллов ноль', async () => {
    const [first, ...rest] = WALLET_DETAIL.memberships
    await noQuestion({
      ...WALLET_DETAIL,
      memberships: [{ ...first, points: 0 }, ...rest],
      pointsIntent: null,
    })
  })

  it('«КОПЛЮ / ТРАЧУ» НЕ СПРАШИВАЕМ: заведений ещё нет', async () => {
    await noQuestion({
      ...WALLET_DETAIL,
      totalPoints: 0,
      memberships: [],
      vouchers: [],
      pointsIntent: null,
    })
  })

  it('«КОПЛЮ / ТРАЧУ» НЕ СПРАШИВАЕМ: заведение баллы не принимает', async () => {
    await noQuestion(
      { ...WALLET_DETAIL, pointsIntent: null },
      {
        tenantId: KATA_ID,
        vertical: 'RESTAURANT',
        address: null,
        brand: { color: null, logo: null, cover: null },
        mode: 'CASHBACK',
        earnRate: 5,
        redeemRate: 0,
        rating: null,
        friendReward: 'POINTS',
        welcome: null,
        progress: null,
        tiers: [],
      },
    )
  })

  it('ИЗ «КАК ПОТРАТИТЬ» — ТОТ ЖЕ ЛИСТ С ВЫБОРОМ, А ПОСЛЕ ЧЕКА СНОВА «КОПЛЮ»', async () => {
    let intent: string | null = 'SPEND'
    stubApi({ '/v1/guest/wallet': () => json({ ...WALLET_DETAIL, pointsIntent: intent }) })
    render(<App />)
    await signIn()
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(t('spend.how')) }))
    expect(await screen.findByText(t('spend.choose'))).toBeVisible()

    await openCode()
    expect(await screen.findByRole('button', { name: t('choice.spend') })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    // Чек проведён: сервер выбор погасил, карта узнаёт при возврате на экран.
    intent = null
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    fireEvent(window, new Event('visibilitychange'))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('choice.save') })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })
    vi.mocked(Date.now).mockRestore()
  })

  it('СПЕЦПРЕДЛОЖЕНИЕ СОСЕДА — СВОЕЙ КАРТОЧКОЙ: отсчёт, код карты и «Вступить»', async () => {
    const [gift] = WALLET_DETAIL.vouchers
    // Гость там ещё не состоит.
    const NEW_ID = '99999999-9999-4999-8999-999999999999'
    let joined = ''
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_DETAIL,
          vouchers: [
            {
              ...gift,
              tenantId: NEW_ID,
              title: 'Скидка ฿150',
              special: {
                startsInSec: 0,
                endsInSec: 28 * 3600,
                terms: 'На чек от ฿500, до 18 декабря включительно',
              },
            },
          ],
        }),
      [`/v1/guest/venues/${NEW_ID}/join`]: () => {
        joined = NEW_ID
        return json({ tenantId: NEW_ID, brandName: 'Sabai Thai Massage', joined: true })
      },
    })
    render(<App />)
    await signIn()

    const offer = within(await screen.findByRole('region', { name: 'Скидка ฿150' }))
    expect(offer.getByText('Sabai Thai Massage')).toBeInTheDocument()
    expect(offer.getByText('На чек от ฿500, до 18 декабря включительно')).toBeInTheDocument()
    expect(offer.getByText(/1 .* 4|1 .* 3/)).toBeInTheDocument()
    // Второй раз — ни «От соседей», ни плиткой с кодом.
    expect(screen.queryByRole('region', { name: t('neighbours.title') })).toBeNull()
    expect(screen.queryByText('SABAI-FEET')).toBeNull()

    fireEvent.click(
      offer.getByRole('button', {
        name: t('offer.join').replace('{venue}', 'Sabai Thai Massage'),
      }),
    )
    await waitFor(() => {
      expect(joined).toBe(NEW_ID)
    })

    fireEvent.click(offer.getByRole('button', { name: t('code.open') }))
    expect(await screen.findByRole('dialog', { name: t('code.title') })).toBeInTheDocument()
  })

  it('нажатие «Заказать» берёт билет и открывает сайт с ним; без билета — голый адрес', async () => {
    let ticketFails = false
    stubApi({
      '/v1/guest/wallet': () => json(WALLET_DETAIL),
      [`/v1/guest/venues/${KATA_ID}/order-ticket`]: () =>
        ticketFails
          ? json({ error: { code: 'INTERNAL', message: 'Сбой' } }, 500)
          : json({ url: 'https://kata.example/order#lt=TICKET' }),
    })
    const replace = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: null, location: { replace } } as never)
    render(<App />)
    await signIn()
    await findCard()

    fireEvent.click(await screen.findByRole('link', { name: t('order.action') }))
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('https://kata.example/order#lt=TICKET'),
    )
    expect(
      fetchCalls().some(
        ([input, init]) =>
          pathOf(input) === `/v1/guest/venues/${KATA_ID}/order-ticket` && init?.method === 'POST',
      ),
    ).toBe(true)

    ticketFails = true
    await waitFor(() =>
      expect(screen.getByRole('link', { name: t('order.action') })).toHaveAttribute(
        'aria-busy',
        'false',
      ),
    )
    fireEvent.click(screen.getByRole('link', { name: t('order.action') }))
    await waitFor(() => expect(replace).toHaveBeenLastCalledWith('https://kata.example/order'))
  })

  it('«Мои заказы»: статус и оплата; кнопка открывает сайт с билетом и номером заказа', async () => {
    stubApi({
      '/v1/guest/wallet': () => json(WALLET_DETAIL),
      '/v1/guest/orders?offset=0': () => json({ items: [ORDER, DONE_ORDER], hasMore: false }),
      [`/v1/guest/venues/${KATA_ID}/order-ticket`]: () =>
        json({ url: 'https://kata.example/order#lt=TICKET' }),
    })
    const replace = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: null, location: { replace } } as never)
    render(<App />)
    await signIn()
    await findCard()

    // Заказ в работе — первой строкой главной.
    fireEvent.click(await screen.findByRole('link', { name: /Принят — выберите оплату/ }))
    expect(await screen.findByRole('heading', { name: t('orders.title') })).toBeInTheDocument()

    const [first, second] = screen.getAllByRole('listitem')
    expect(within(first!).getByText(t('orders.unpaid'))).toBeInTheDocument()
    expect(within(first!).getByText('Борщ × 2')).toBeInTheDocument()
    expect(within(second!).getByText(t('orders.status.DONE'))).toBeInTheDocument()
    expect(within(second!).getByText(t('orders.paid'))).toBeInTheDocument()

    fireEvent.click(within(first!).getByRole('button', { name: t('orders.pay') }))
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('https://kata.example/order#lt=TICKET&lo=412'),
    )
  })

  it.each([
    ['заказов не было — строки нет', [], 0],
    ['заказ пришёл — строка есть', [DONE_ORDER], 1],
  ])('«Мои заказы» в профиле: %s', async (_name, items, rows) => {
    stubApi({ '/v1/guest/orders?offset=0': () => json({ items, hasMore: false }) })
    render(<App />)
    await signIn()
    await goTab('nav.profile')
    await screen.findByRole('link', { name: new RegExp(t('profile.history')) })
    expect(screen.queryAllByRole('link', { name: new RegExp(t('profile.orders')) })).toHaveLength(
      rows,
    )
  })

  it('«Мои заказы»: сервер новее приложения — незнакомый статус и лишнее поле список не роняют', async () => {
    stubApi({
      '/v1/guest/orders?offset=0': () =>
        json({ items: [{ ...ORDER, status: 'DRONE_LANDED', tips: 1 }], hasMore: false }),
    })
    render(<App />)
    await signIn()
    await findCard()
    expect(
      await screen.findByRole('link', { name: new RegExp(t('orders.status.other')) }),
    ).toBeInTheDocument()
  })

  it('API старше карты (без новых полей) — ни кнопки, ни блока, карта работает', async () => {
    stubApi({ '/v1/guest/wallet': () => json(WALLET_RESPONSE) })
    render(<App />)
    await signIn()
    await findCard()

    expect(screen.queryByRole('link', { name: t('order.action') })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: t('neighbours.title') })).not.toBeInTheDocument()
  })

  it('список «Заведения»: «Заказать» и пометка «дарит вам» у заведения с подарком', async () => {
    stubApi({
      '/v1/guest/wallet': () => json(WALLET_DETAIL),
      '/v1/guest/venues': () =>
        json({
          items: [
            {
              tenantId: SABAI_ID,
              brandName: 'Sabai Thai Massage',
              address: null,
              mode: 'CASHBACK',
              earnRate: 8,
              welcome: null,
              joined: false,
              orderUrl: 'https://sabai.example',
            },
          ],
        }),
    })
    render(<App />)
    await signIn()
    await findCard()
    fireEvent.click(screen.getByRole('link', { name: t('venues.add') }))

    const sabai = within(await screen.findByRole('region', { name: 'Sabai Thai Massage' }))
    expect(
      sabai.getByText(t('venues.gift').replace('{title}', 'Массаж стоп в подарок'), {
        exact: false,
      }),
    ).toBeInTheDocument()
    fireEvent.click(sabai.getByRole('button', { name: `${t('venues.join')}: Sabai Thai Massage` }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Sabai Thai Massage' }))
    expect(sheet.getByRole('link', { name: t('order.action') })).toHaveAttribute(
      'href',
      'https://sabai.example',
    )
  })
})

describe('Сообщения от заведения: своего бота нет', () => {
  const unavailable = (): RegExp =>
    new RegExp(`${t('venueBot.connect')} · ${t('venueBot.unavailable')}`)

  it('кошелёк знает заранее (venueBot: false) — сразу «Пока недоступно», без запроса', async () => {
    stubApi({
      '/v1/guest/wallet': () =>
        json({
          ...WALLET_RESPONSE,
          memberships: WALLET_RESPONSE.memberships.map((membership) => ({
            ...membership,
            venueBot: false,
          })),
        }),
    })
    render(<App />)
    await signIn()
    await findCard()

    expect(await screen.findByRole('button', { name: unavailable() })).toBeDisabled()
    expect(fetchCalls().some(([input]) => pathOf(input).includes('/bot/invite'))).toBe(false)
  })

  it('API старше карты — после ответа «нет бота» кнопка остаётся: «Пока недоступно»', async () => {
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/bot/invite`]: () =>
        json({ error: { code: 'NOT_FOUND', message: 'У заведения нет своего бота' } }, 404),
    })
    render(<App />)
    await signIn()
    await findCard()

    fireEvent.click(await screen.findByRole('button', { name: t('venueBot.connect') }))

    expect(await screen.findByRole('button', { name: unavailable() })).toBeDisabled()
  })

  it('сбой сервера — не «Пока недоступно»: кнопка снова доступна', async () => {
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/bot/invite`]: () =>
        json({ error: { code: 'INTERNAL', message: 'Сбой' } }, 500),
    })
    render(<App />)
    await signIn()
    await findCard()

    fireEvent.click(await screen.findByRole('button', { name: t('venueBot.connect') }))

    expect(await screen.findByRole('button', { name: t('venueBot.connect') })).toBeEnabled()
    expect(screen.queryByRole('button', { name: unavailable() })).not.toBeInTheDocument()
  })
})

describe('Партнёр-блогер', () => {
  const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAAAA'

  it('ПРИГЛАШЕНИЕ БЛОГЕРУ, ОТКРЫТОЕ ДО ВХОДА, ПРИВЯЗЫВАЕТ ЕГО ПОСЛЕ ВХОДА И ПОКАЗЫВАЕТ ПРОМОКОД', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&partner=${TOKEN.toLowerCase()}`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/partner/claim`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', promoCode: 'ANNA10' }),
    })
    render(<App />)

    await signIn()

    expect(
      await screen.findByText(
        t('invite.claim.partner')
          .replace('{venue}', 'Kata Beach Kitchen')
          .replace('{code}', 'ANNA10'),
      ),
    ).toBeInTheDocument()
    const claim = fetchCalls().find(([input]) => pathOf(input).endsWith('/partner/claim'))
    expect(JSON.parse(claim?.[1]?.body as string)).toEqual({ token: TOKEN })
    expect(window.location.search).toBe('')
  })

  it('ПОСЛЕ ПРИГЛАШЕНИЯ КАРТА ОТКРЫВАЕТСЯ НА ЗАВЕДЕНИИ, КУДА ПОЗВАЛИ', async () => {
    const SABAI_ID = '44444444-4444-4444-8444-444444444444'
    window.history.replaceState(null, '', `/?venue=${SABAI_ID}&partner=${TOKEN}`)
    stubApi({
      [`/v1/guest/venues/${SABAI_ID}/partner/claim`]: () =>
        json({ tenantId: SABAI_ID, brandName: 'Sabai Thai Massage', promoCode: 'ANNA10' }),
    })
    render(<App />)

    await signIn()

    // Без выбора открылось бы первое — Kata, и «цифры ниже» были бы неправдой.
    expect(await screen.findByRole('region', { name: 'Sabai Thai Massage' })).toBeInTheDocument()
  })

  it('КОШЕЛЁК, ЗАПРОШЕННЫЙ ДО ВСТУПЛЕНИЯ, НЕ ПРЯЧЕТ НОВОЕ ЗАВЕДЕНИЕ', async () => {
    const [kata] = WALLET_RESPONSE.memberships
    const SABAI_ID = '44444444-4444-4444-8444-444444444444'
    window.history.replaceState(null, '', `/?venue=${SABAI_ID}&partner=${TOKEN}`)
    let claimed = false
    stubApi({
      [`/v1/guest/venues/${SABAI_ID}/partner/claim`]: () => {
        claimed = true
        return json({ tenantId: SABAI_ID, brandName: 'Sabai Thai Massage', promoCode: 'ANNA10' })
      },
      '/v1/guest/wallet': () =>
        json(
          claimed ? WALLET_WITHOUT_VOUCHERS : { ...WALLET_WITHOUT_VOUCHERS, memberships: [kata] },
        ),
    })
    // Первый ответ кошелька (ещё без Sabai) идёт медленно и приходит уже после приёма.
    const instant = globalThis.fetch
    let walletCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await instant(input, init)
        if (pathOf(input).startsWith('/v1/guest/wallet') && (walletCalls += 1) === 1) {
          await new Promise((resolve) => setTimeout(resolve, 150))
        }
        return response
      }),
    )
    render(<App />)

    await signIn()

    expect(await screen.findByRole('region', { name: 'Sabai Thai Massage' })).toBeInTheDocument()
  })

  it('использованное приглашение — гость узнаёт, что просить новое', async () => {
    window.history.replaceState(null, '', `/?venue=${KATA_ID}&partner=${TOKEN}`)
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/partner/claim`]: () =>
        json({ error: { code: 'CLAIM_NOT_FOUND', message: 'нет' } }, 404),
    })
    render(<App />)

    await signIn()

    expect(await screen.findByText(t('invite.claim.partnerNotFound'))).toBeInTheDocument()
  })

  it('«Я ПАРТНЁР» — ТОЛЬКО ГДЕ ГОСТЬ БЛОГЕР: ПРОМОКОД, К ВЫПЛАТЕ, ГОСТИ И ССЫЛКА', async () => {
    const [kata, sabai] = WALLET_RESPONSE.memberships
    stubApi({
      '/v1/guest/wallet': () =>
        json({ ...WALLET_RESPONSE, memberships: [{ ...kata, partner: true }, sabai] }),
      [`/v1/guest/venues/${KATA_ID}/partner`]: () =>
        json({
          tenantId: KATA_ID,
          name: 'Анна',
          promoCode: 'ANNA10',
          isActive: true,
          joinUrl: `https://card.example/?venue=${KATA_ID}&src=G94WGKXX`,
          pct: 12.5,
          firstOrderFixed: 0,
          months: 3,
          payout: 'money',
          holdDays: 7,
          totals: {
            guests: 12,
            orders: 30,
            revenue: 4_500_000,
            accrued: 450_000,
            paid: 200_000,
            due: 150_000,
            holding: 100_000,
          },
        }),
    })
    render(<App />)

    await signIn()

    const code = await screen.findByText(t('partner.code').replace('{code}', 'ANNA10'))
    const block = code.closest('section') as HTMLElement
    expect(block).toHaveAccessibleName(t('partner.title'))
    expect(
      within(block).getByText(
        t('partner.stats').replace('{guests}', '12').replace('{orders}', '30'),
      ),
    ).toBeInTheDocument()
    expect(within(block).getByLabelText(t('partner.link'))).toHaveValue(
      `https://card.example/?venue=${KATA_ID}&src=G94WGKXX`,
    )
    expect(within(block).getByText(/12,5/)).toBeInTheDocument()
  })

  it('не блогер — запроса «Я партнёр» нет', async () => {
    stubApi()
    render(<App />)

    await signIn()
    await screen.findAllByText('Kata Beach Kitchen')

    expect(screen.queryByRole('region', { name: t('partner.title') })).toBeNull()
    expect(fetchCalls().some(([input]) => pathOf(input).endsWith('/partner'))).toBe(false)
  })
})

describe('Пять экранов, как у UDS (владелец 16.12.2026)', () => {
  it('НИЖНЕЕ МЕНЮ: ГЛАВНАЯ · ЗАВЕДЕНИЯ · МОИ КАРТЫ · ДРУЗЬЯ · ПРОФИЛЬ', async () => {
    stubApi()
    render(<App />)
    await signIn()

    const nav = within(await screen.findByRole('navigation', { name: t('nav.title') }))
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual([
      t('nav.home'),
      t('nav.venues'),
      t('nav.cards'),
      t('nav.friends'),
      t('nav.profile'),
    ])
    expect(nav.getByRole('link', { name: t('nav.home') })).toHaveAttribute('aria-current', 'page')

    // «Мои карты» — плитки с балансом; нажал — главная на этом заведении.
    await goTab('nav.cards')
    fireEvent.click(await screen.findByRole('button', { name: /Sabai Thai Massage/ }))
    expect(await screen.findByRole('region', { name: 'Sabai Thai Massage' })).toBeInTheDocument()
  })

  it('ЦИФРЫ НЕ ПРИШЛИ — В QR ЗАПАСНОЙ ТОКЕН: ПЛОТНЕЕ, НО КАССА ЕГО ЧИТАЕТ', async () => {
    stubApi({
      '/v1/guest/card-code': () => json({ error: { code: 'X', message: 'нет' } }, 500),
      // Токен длиной с настоящий JWT (~180 знаков): короткий уместился бы в 21×21.
      '/v1/guest/qr-token': () => json({ token: `eyJ.${'x'.repeat(170)}.sig`, expiresIn: 300 }),
    })
    render(<App />)
    await signIn()

    fireEvent.click(await findCard())
    const sheet = within(await screen.findByRole('dialog', { name: t('code.title') }))
    const qr = await sheet.findByRole('img', { name: t('card.qr.alt') }, { timeout: 8000 })
    expect(Number(qr.getAttribute('data-modules'))).toBeGreaterThan(21)
  }, 15_000)

  it('ИСТОРИЯ: ФИЛЬТР «ПОКУПКИ» СПРАШИВАЕТ СЕРВЕР, А НЕ ПРЯЧЕТ СТРОКИ НА ТЕЛЕФОНЕ', async () => {
    stubApi({ '/v1/guest/history': () => json({ items: [], hasMore: false }) })
    render(<App />)
    await signIn()
    await openFromProfile('profile.history')

    fireEvent.click(await screen.findByRole('button', { name: t('history.filter.purchases') }))

    await waitFor(() => {
      expect(
        fetchCalls().some(([input]) =>
          pathOf(input).includes('/guest/history?offset=0&group=PURCHASES'),
        ),
      ).toBe(true)
    })
    expect(await screen.findByText(t('history.emptyFilter'))).toBeInTheDocument()
  })

  it('СКАНЕР БЕЗ КАМЕРЫ — СРАЗУ РУЧНОЙ ВВОД; ССЫЛКА ДРУГА ПРИНИМАЕТСЯ НА ГЛАВНОЙ', async () => {
    stubApi({
      [`/v1/guest/venues/${KATA_ID}/referral/accept`]: () =>
        json({ tenantId: KATA_ID, brandName: 'Kata Beach Kitchen', joined: true }),
    })
    render(<App />)
    await signIn()

    fireEvent.click(await screen.findByRole('link', { name: t('scan.open') }))
    fireEvent.change(await screen.findByLabelText(t('scan.manualLabel')), {
      target: { value: `https://card.example/?venue=${KATA_ID}&ref=${INVITE_CODE}` },
    })
    fireEvent.click(screen.getByRole('button', { name: t('scan.submit') }))

    expect(
      await screen.findByText(t('invite.claim.joined').replace('{venue}', 'Kata Beach Kitchen')),
    ).toBeInTheDocument()
  })

  it('ЧУЖОЙ КОД В СКАНЕРЕ — ГОСТЬ ВИДИТ «НЕ НАШ КОД», А НЕ ТИШИНУ', async () => {
    stubApi()
    render(<App />)
    await signIn()

    fireEvent.click(await screen.findByRole('link', { name: t('scan.open') }))
    fireEvent.change(await screen.findByLabelText(t('scan.manualLabel')), {
      target: { value: 'WIFI:S:guest;;' },
    })
    fireEvent.click(screen.getByRole('button', { name: t('scan.submit') }))

    expect(await screen.findByRole('alert')).toHaveTextContent(t('scan.unknown'))
  })
})
