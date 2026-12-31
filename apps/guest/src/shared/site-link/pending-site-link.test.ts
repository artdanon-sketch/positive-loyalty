import { beforeEach, describe, expect, it } from 'vitest'

import {
  captureSiteLink,
  clearSiteLink,
  readLinkWay,
  readSiteLink,
  rememberLinkWay,
  rememberSiteLink,
} from './pending-site-link'

const CODE = 'AbCdEfGhIjKlMnOpQr_-12'

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Заявка сайта, открытая до входа', () => {
  it('программа: ?link= запоминается, адрес очищается, остальное в нём остаётся', () => {
    window.history.replaceState(null, '', `/?lang=th&link=${CODE}#top`)
    expect(captureSiteLink()).toBe(true)
    expect(readSiteLink()).toBe(CODE)
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/?lang=th#top',
    )
  })

  it('мусор в ?link= не запоминается, но из адреса уходит', () => {
    window.history.replaceState(null, '', '/?link=<script>')
    expect(captureSiteLink()).toBe(false)
    expect(readSiteLink()).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('Telegram: l_<код> принимается один раз — повторное открытие мини-приложения не тянет старый код', () => {
    window.history.replaceState(null, '', `/?tgWebAppStartParam=l_${CODE}`)
    expect(captureSiteLink()).toBe(true)
    expect(readSiteLink()).toBe(CODE)
    clearSiteLink()
    expect(captureSiteLink()).toBe(false)
    expect(readSiteLink()).toBeNull()
  })

  it('запомненное старше 10 минут не поднимается', () => {
    rememberSiteLink(CODE)
    expect(readSiteLink(Date.now() + 9 * 60_000)).toBe(CODE)
    expect(readSiteLink(Date.now() + 11 * 60_000)).toBeNull()
  })

  it('выбор способа: запомнить, забыть, мусор — null', () => {
    rememberLinkWay('telegram')
    expect(readLinkWay()).toBe('telegram')
    rememberLinkWay(null)
    expect(readLinkWay()).toBeNull()
    window.localStorage.setItem('positive.guest.link-way', 'fax')
    expect(readLinkWay()).toBeNull()
  })
})
