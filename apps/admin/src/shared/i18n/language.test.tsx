import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  formatBaht,
  formatBirthday,
  formatCalendarDay,
  formatDate,
  formatMoney,
} from '../format/format'
import { LanguageSelect, LanguageSwitch } from '../ui/language-switch'
import {
  applyLocale,
  getInitialLocale,
  LanguageProvider,
  LOCALE_STORAGE_KEY,
  t,
  useT,
} from './index'

const device = (...languages: string[]): void => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Язык при первом запуске', () => {
  it('берётся у устройства, незнакомый — английский', () => {
    window.localStorage.clear()

    device('ru-RU', 'en-US')
    expect(getInitialLocale()).toBe('ru')
    device('de-DE', 'en-AU', 'ru')
    expect(getInitialLocale()).toBe('en')
    device('th-TH', 'en-US')
    expect(getInitialLocale()).toBe('th')
    device('de-DE')
    expect(getInitialLocale()).toBe('en')
  })

  it('выбор на устройстве важнее его языка', () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'ru')
    device('en-US')
    expect(getInitialLocale()).toBe('ru')
  })
})

describe('Переключатель языка', () => {
  const Sample = (): string => `${useT()('auth.logout')} ${formatBaht(122_050)}`

  it.each([
    [
      'кнопки',
      <LanguageSwitch key="switch" />,
      () => fireEvent.click(screen.getByRole('radio', { name: 'English' })),
    ],
    [
      'список',
      <LanguageSelect key="select" />,
      () => fireEvent.change(screen.getByRole('combobox'), { target: { value: 'en' } }),
    ],
  ] as const)('%s: слова и деньги меняются сразу, выбор запоминается', (_name, control, pick) => {
    render(
      <LanguageProvider>
        {control}
        <p data-testid="sample">
          <Sample />
        </p>
      </LanguageProvider>,
    )
    expect(screen.getByTestId('sample')).toHaveTextContent(`${t('auth.logout', 'ru')} 1 220,50 ฿`)

    pick()

    expect(screen.getByTestId('sample')).toHaveTextContent(`${t('auth.logout', 'en')} ฿1,220.50`)
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(document.title).toBe(t('app.title', 'en'))
  })
})

describe('Числа и даты — на языке экрана', () => {
  it('ru', () => {
    expect(formatMoney(12_000)).toBe('120 ฿')
    expect(formatCalendarDay('2026-09-15')).toBe('15.09.2026')
    expect(formatBirthday({ day: 4, month: 2, year: null })).toBe('04.02')
  })

  it('th: год буддийский, знак бата впереди', () => {
    applyLocale('th')
    expect(formatMoney(122_050)).toBe('฿1,220.50')
    expect(formatCalendarDay('2026-09-15')).toBe('15/09/2569')
    expect(formatDate('2026-09-15T05:00:00Z')).toBe('15/09/2569')
    expect(formatBirthday({ day: 4, month: 2, year: 1990 })).toBe('04/02/2533')
  })

  it('en', () => {
    applyLocale('en')
    expect(formatMoney(12_000)).toBe('฿120')
    expect(formatCalendarDay('2026-09-15')).toBe('15/09/2026')
    expect(formatDate('2026-09-15T05:00:00Z')).toBe('15/09/2026')
    expect(formatBirthday({ day: 4, month: 2, year: 1990 })).toBe('04/02/1990')
  })
})
