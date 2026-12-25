import type { SetupStep } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { useSetup } from '../hooks'

/**
 * Незавершённая настройка — ОДНОЙ СТРОКОЙ, с одним действием (владелец 26.12.2026).
 * docs/11, У11. Ссылка ведёт туда, где шаг делают: сделан — на его месте следующий.
 */
const STEPS: Readonly<
  Record<
    SetupStep,
    { readonly to: string; readonly title: TranslationKey; readonly action: TranslationKey }
  >
> = {
  PROGRAM: {
    to: '/settings?section=program',
    title: 'today.setup.PROGRAM',
    action: 'today.setup.PROGRAM.action',
  },
  CASHIER: { to: '/team', title: 'today.setup.CASHIER', action: 'today.setup.CASHIER.action' },
  OFFER: { to: '/offers/new', title: 'today.setup.OFFER', action: 'today.setup.OFFER.action' },
  // Здесь же печатают табличку с QR.
  CHANNEL: {
    to: '/settings?section=sources',
    title: 'today.setup.CHANNEL',
    action: 'today.setup.CHANNEL.action',
  },
}

export function SetupLine(): ReactElement | null {
  const t = useT()
  const steps = useSetup(true).data?.setup ?? []
  const left = steps.filter((item) => !item.done)
  const next = left[0]

  if (next === undefined) {
    return null
  }

  const { to, title, action } = STEPS[next.step]

  return (
    <section className="setup-line" aria-label={t('today.setup.title')}>
      <p>
        <b>{t(title)}</b>
        <span>{fill(t('today.setup.left'), { n: left.length, all: steps.length })}</span>
      </p>
      <Link className="button" to={to}>
        {t(action)}
      </Link>
    </section>
  )
}
