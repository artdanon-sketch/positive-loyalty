import type { SetupStep } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useAuth } from '../../../shared/auth/auth-context'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { useToday } from '../hooks'

/**
 * «Настройте за 5 минут». docs/11, У11.
 *
 * ТОЛЬКО НЕСДЕЛАННЫЕ И ТОЛЬКО ВЛАДЕЛЬЦУ. Сделанный шаг исчезает сам, а менеджеру
 * ссылки в настройки и команду ответили бы отказом — это разделы владельца.
 */
const SETUP: Readonly<
  Record<
    SetupStep,
    { readonly to: string; readonly title: TranslationKey; readonly hint: TranslationKey }
  >
> = {
  PROGRAM: { to: '/settings', title: 'today.setup.PROGRAM', hint: 'today.setup.PROGRAM.hint' },
  CASHIER: { to: '/team', title: 'today.setup.CASHIER', hint: 'today.setup.CASHIER.hint' },
  OFFER: { to: '/offers/new', title: 'today.setup.OFFER', hint: 'today.setup.OFFER.hint' },
  CHANNEL: { to: '/settings', title: 'today.setup.CHANNEL', hint: 'today.setup.CHANNEL.hint' },
}

export function SetupCards(): ReactElement | null {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const today = useToday()
  const pending = isOwner ? (today.data?.setup ?? []).filter((item) => !item.done) : []

  if (pending.length === 0) {
    return null
  }

  return (
    <section className="setup" aria-labelledby="setup-title">
      <h2 className="overview__title" id="setup-title">
        {t('today.setup.title')}
      </h2>
      <ul className="setup__list">
        {pending.map((item) => (
          <li key={item.step}>
            <Link className="setup__card" to={SETUP[item.step].to}>
              <b>{t(SETUP[item.step].title)}</b>
              <span className="setup__cardHint">{t(SETUP[item.step].hint)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
