import { fireEvent, render, screen } from '@testing-library/react'
import type { VenuePlace } from '@positive/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LanguageProvider } from '../../../shared/i18n'

import { PlaceSettings } from './place-settings'

/** Категория и точка на карте. Хуки подменены; сервер — в guest-venue-list.integration-spec. */

const state = vi.hoisted((): { place: VenuePlace; save: ReturnType<typeof vi.fn> } => ({
  place: { category: null, point: null },
  save: vi.fn(),
}))

vi.mock('../brand-hooks', () => ({
  usePlace: () => ({ isError: false, data: state.place }),
  useSavePlace: () => ({ isPending: false, isError: false, mutate: state.save }),
}))

const show = (place: VenuePlace): void => {
  state.place = place
  render(
    <LanguageProvider>
      <PlaceSettings />
    </LanguageProvider>,
  )
}
const IZBA = { lat: 7.992842, lng: 98.2935969 }

describe('Как вас видит гость: категория и точка', () => {
  beforeEach(() => {
    state.save.mockClear()
  })

  it('ТОЧКА ИЗ ДЛИННОЙ ССЫЛКИ; КАТЕГОРИЯ ПРИ ЭТОМ НЕ СБИВАЕТСЯ', () => {
    show({ category: 'RUSSIAN', point: null })
    fireEvent.change(screen.getByRole('textbox', { name: /Точка на карте/ }), {
      target: { value: 'https://www.google.com/maps/@7.992842,98.2935969,17z' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить точку' }))

    expect(state.save.mock.calls[0]?.[0]).toEqual({ category: 'RUSSIAN', point: IZBA })
  })

  it('короткая ссылка без координат — подсказка, сохранить нельзя', () => {
    show({ category: null, point: null })
    fireEvent.change(screen.getByRole('textbox', { name: /Точка на карте/ }), {
      target: { value: 'https://maps.app.goo.gl/RykukQRMPN2Gj9dz8' },
    })

    expect(screen.getByText(/Короткая ссылка их не содержит/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Сохранить точку' })).toBeDisabled()
  })

  it('категория меняется, точка остаётся; «Не выбрана» — убрать', () => {
    show({ category: 'SUSHI', point: IZBA })
    const kind = screen.getByRole('combobox', { name: /Категория/ })
    fireEvent.change(kind, { target: { value: 'THAI' } })
    fireEvent.change(kind, { target: { value: '' } })

    expect(state.save.mock.calls.map(([input]) => input as VenuePlace)).toEqual([
      { category: 'THAI', point: IZBA },
      { category: null, point: IZBA },
    ])
    expect(screen.getByRole('link', { name: 'Проверить на карте' })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=7.992842%2C98.2935969',
    )
  })
})
