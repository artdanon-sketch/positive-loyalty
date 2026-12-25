import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Camera } from './camera'

vi.mock('../../../shared/i18n/i18n-context', () => ({ useT: () => (key: string) => key }))
vi.mock('../scanner-support', () => ({ getDetector: () => undefined }))

describe('камера гостя', () => {
  afterEach(() => vi.clearAllMocks())

  it.each(['playing', 'loadedData'] as const)('видео спрятано до первого кадра (%s)', (event) => {
    const { container } = render(<Camera onFound={vi.fn()} onFail={vi.fn()} />)
    const video = container.querySelector('video') as HTMLVideoElement

    expect(video.getAttribute('poster')).toMatch(/^data:image\/gif/)
    expect(video).toHaveClass('scan__video--waiting')
    expect(screen.getByRole('status')).toHaveTextContent('scan.starting')

    fireEvent[event](video)

    expect(video).not.toHaveClass('scan__video--waiting')
    expect(screen.queryByRole('status')).toBeNull()
  })
})
