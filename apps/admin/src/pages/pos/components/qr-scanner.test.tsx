import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { QrScanner } from './qr-scanner'

vi.mock('../../../shared/i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./scanner-support', () => ({
  getDetectorConstructor: () => undefined,
  isScannerSupported: () => true,
}))

afterEach(cleanup)

describe('сканер кассира', () => {
  it('видео спрятано до первого кадра', () => {
    const { container } = render(<QrScanner onFound={vi.fn()} />)
    const video = container.querySelector('video') as HTMLVideoElement

    expect(video.getAttribute('poster')).toMatch(/^data:image\/gif/)
    expect(video).toHaveClass('scanner__video--waiting')
    expect(screen.getByRole('status')).toHaveTextContent('pos.scan.starting')

    fireEvent.playing(video)

    expect(video).not.toHaveClass('scanner__video--waiting')
    expect(screen.queryByRole('status')).toBeNull()
  })
})
