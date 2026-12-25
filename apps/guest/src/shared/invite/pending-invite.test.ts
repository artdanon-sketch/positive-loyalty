import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readSelectedVenue } from '../venue/selected-venue'

import { captureInvite, clearInvite, inviteFromLink, readInvite } from './pending-invite'

const VENUE = '33333333-3333-4333-8333-333333333333'

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Ссылка в заведение, открытая до входа', () => {
  it('КОД ИЗ АДРЕСА ЗАПОМИНАЕТСЯ ДО ВХОДА, А АДРЕС ОЧИЩАЕТСЯ — ОСТАЛЬНОЕ В НЁМ ОСТАЁТСЯ', () => {
    window.history.replaceState(null, '', `/?lang=th&venue=${VENUE}&ref=7kq2mx4p#top`)

    captureInvite()

    expect(readInvite()).toEqual({ kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' })
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/?lang=th#top',
    )
  })

  it('ССЫЛКА ТАБЛИЧКИ — ЭТО ИСТОЧНИК, А ЕСЛИ В ССЫЛКЕ ЕСТЬ И ДРУГ, ТО ПРИГЛАШЕНИЕ', () => {
    window.history.replaceState(null, '', `/?venue=${VENUE}&src=tbr2k7qx`)
    captureInvite()
    expect(readInvite()).toEqual({ kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' })
    expect(window.location.search).toBe('')

    window.history.replaceState(null, '', `/?venue=${VENUE}&src=TBR2K7QX&ref=7KQ2MX4P`)
    captureInvite()
    expect(readInvite()).toEqual({ kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' })
    expect(window.location.search).toBe('')
  })

  it('КНОПКА ПОД СООБЩЕНИЕМ О БАЛЛАХ ОТКРЫВАЕТ КАРТУ СВОЕГО ЗАВЕДЕНИЯ, А ПРИГЛАШЕНИЕ — НЕТ', () => {
    window.history.replaceState(null, '', `/?venue=${VENUE}`)
    captureInvite()
    expect(readSelectedVenue()).toBe(VENUE)
    expect(readInvite()).toBeNull()
    expect(window.location.search).toBe('')

    window.localStorage.clear()
    window.history.replaceState(null, '', `/?venue=${VENUE}&ref=7KQ2MX4P`)
    captureInvite()
    expect(readSelectedVenue()).toBeNull()

    window.history.replaceState(null, '', '/?venue=kata')
    captureInvite()
    expect(readSelectedVenue()).toBeNull()
  })

  it('битая ссылка не запоминается, но из адреса всё равно убирается', () => {
    window.history.replaceState(null, '', '/?venue=kata&ref=IO01')

    captureInvite()

    expect(readInvite()).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('без ссылки в адресе запомненное не стирается, а адрес не трогается', () => {
    window.localStorage.setItem(
      'positive.guest.invite',
      JSON.stringify({ kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' }),
    )
    window.history.replaceState(null, '', '/?lang=th')

    captureInvite()

    expect(window.location.search).toBe('?lang=th')
    expect(readInvite()).toEqual({ kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' })

    clearInvite()
    expect(readInvite()).toBeNull()
  })

  it('запомненное до появления источников читается как приглашение друга, мусор — не читается', () => {
    window.localStorage.setItem(
      'positive.guest.invite',
      JSON.stringify({ tenantId: VENUE, code: '7KQ2MX4P' }),
    )
    expect(readInvite()).toEqual({ kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' })

    window.localStorage.setItem('positive.guest.invite', '{"tenantId":"x"')
    expect(readInvite()).toBeNull()

    window.localStorage.setItem('positive.guest.invite', JSON.stringify({ tenantId: VENUE }))
    expect(readInvite()).toBeNull()
  })
})

describe('Сканер и ручной ввод', () => {
  it('понимает и ссылку таблички для Telegram', () => {
    expect(inviteFromLink(`https://t.me/positive_bot?startapp=${VENUE}_src_TBR2K7QX`)).toEqual({
      kind: 'channel',
      tenantId: VENUE,
      code: 'TBR2K7QX',
    })
    expect(inviteFromLink('https://t.me/positive_bot?startapp=promo')).toBeNull()
  })
})

describe('Ссылка в заведение внутри Telegram', () => {
  const PARAM = `${VENUE}_src_TBR2K7QX`

  const openInTelegram = (startParam: string | undefined, search = ''): void => {
    ;(window as unknown as { Telegram?: unknown }).Telegram = {
      WebApp: { initDataUnsafe: startParam === undefined ? {} : { start_param: startParam } },
    }
    window.history.replaceState(null, '', `/${search}`)
  }

  afterEach(() => {
    delete (window as unknown as { Telegram?: unknown }).Telegram
    window.localStorage.clear()
  })

  it('ТАБЛИЧКА t.me/<бот>?startapp=… ЗАПОМИНАЕТСЯ КАК ИСТОЧНИК ЗАВЕДЕНИЯ', () => {
    openInTelegram(PARAM)
    captureInvite()
    expect(readInvite()).toEqual({ kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' })
  })

  it('старый клиент кладёт параметр только в адрес — читается и оттуда', () => {
    openInTelegram(undefined, `?tgWebAppStartParam=${VENUE}_ref_7KQ2MX4P`)
    captureInvite()
    expect(readInvite()).toEqual({ kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' })
  })

  it('тот же параметр второй раз не принимается — гостю не показывают «вы уже гость» при каждом открытии', () => {
    openInTelegram(PARAM)
    captureInvite()
    clearInvite()

    captureInvite()
    expect(readInvite()).toBeNull()
  })

  it('КНОПКА КАРТЫ В ЧАТЕ БОТА (?venue=&ref=): ПЕРВЫЙ РАЗ ПРИНИМАЕТСЯ, ПОВТОРНОЕ НАЖАТИЕ — НЕТ', () => {
    const search = `?venue=${VENUE}&ref=7KQ2MX4P`

    openInTelegram(undefined, search)
    captureInvite()
    expect(readInvite()).toEqual({ kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' })
    expect(window.location.search).toBe('')
    clearInvite()

    openInTelegram(undefined, search)
    captureInvite()
    expect(readInvite()).toBeNull()
  })

  it('чужой параметр не запоминается', () => {
    openInTelegram('promo2026')
    captureInvite()
    expect(readInvite()).toBeNull()
  })
})
