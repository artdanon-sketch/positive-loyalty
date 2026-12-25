import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { LanguageProvider } from '../../../shared/i18n'
import { HoursChart } from './hours-chart'

const draw = (from: number, to: number) => {
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    guests: hour >= from && hour <= to ? 2 : 0,
  }))
  const { container } = render(
    <LanguageProvider>
      <HoursChart hourly={hourly} advice={[]} />
    </LanguageProvider>,
  )
  return {
    labels: [...container.querySelectorAll('.hours__tick')]
      .map((tick) => tick.textContent)
      .filter((text) => text !== ''),
    values: container.querySelectorAll('.hours__col[title$="· 2"]').length,
  }
}

describe('Загрузка по часам: подписи не слипаются', () => {
  it.each([
    [0, 23, ['0', '6', '12', '18', '23']],
    [9, 23, ['9', '12', '18', '23']],
    [5, 19, ['5', '12', '19']],
  ])('%i–%i: подписаны края и каждые шесть часов', (from, to, labels) => {
    const chart = draw(from, to)
    expect(chart.labels).toEqual(labels)
    expect(chart.values).toBe(to - from + 1)
  })

  it('короткий день подписан целиком', () => {
    expect(draw(10, 22).labels).toHaveLength(13)
  })
})
