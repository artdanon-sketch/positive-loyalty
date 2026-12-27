import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { VenueRow } from './venue-row'

const apiRequest = vi.fn()

vi.mock('../../shared/api/api-client', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args) as unknown,
}))

const venues = (n: number) => ({
  items: Array.from({ length: n }, (_, i) => ({
    tenantId: `00000000-0000-4000-8000-00000000000${String(i)}`,
    brandName: `Заведение ${String(i + 1)}`,
    brand: { color: null, logo: null, cover: null },
  })),
})

const show = (n: number) => {
  apiRequest.mockResolvedValue(venues(n))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VenueRow />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  apiRequest.mockReset()
})

// 28.12.2026: Hey Siri включила показ и вытеснила ThaiNuki — плиток было три.
describe('ряд заведений на экране входа', () => {
  it('четыре заведения — четыре плитки, никто не теряется', async () => {
    show(4)

    expect(await screen.findByText('Заведение 4')).toBeVisible()
    expect(screen.getByText('Заведение 1')).toBeVisible()
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument()
  })

  it('шесть — три плитки и «+3»: ряд не разъезжается, видно, что их больше', async () => {
    show(6)

    expect(await screen.findByText('+3')).toBeVisible()
    expect(screen.getByText('Заведение 3')).toBeVisible()
    expect(screen.queryByText('Заведение 4')).not.toBeInTheDocument()
  })
})
