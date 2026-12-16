import { Component } from 'react'
import type { ReactNode } from 'react'

import { Trouble } from './trouble'

interface State {
  readonly error: unknown
}

/** Экран упал при рисовании: без этого гость видел бы белую страницу. */
export class ErrorBoundary extends Component<{ readonly children: ReactNode }, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error ?? new Error('пустая ошибка') }
  }

  override render(): ReactNode {
    return this.state.error === null ? (
      this.props.children
    ) : (
      <main className="card">
        <Trouble
          crash
          error={this.state.error}
          onRetry={() => {
            window.location.assign('/')
          }}
        />
      </main>
    )
  }
}
