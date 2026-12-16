import type { ReactElement } from 'react'
import type { PartnerProgress } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { Bar } from '../../../shared/bar'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'

/**
 * Дорога к деньгам вместо баллов (ТЗ партнёрской программы, раздел 9). «Новых гостей», а не
 * «друзей»: считается вся сеть заведений и только те, кто раньше у нас не был.
 *
 * Правила, порог и экран партнёра — сессия блогеров; здесь только то, что ответил сервер.
 */
export function PartnerRoad({ progress }: { progress: PartnerProgress }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const { state, came, need } = progress

  if (state === 'OFF') {
    return null
  }

  if (state === 'PARTNER') {
    return (
      <Link className="road road--link" to="/partner">
        <span>
          <b>{t('road.partner')}</b>
          {progress.due === undefined ? null : (
            <small>{t('road.due').replace('{amount}', format.bahtShort(progress.due))}</small>
          )}
        </span>
        <span aria-hidden="true">›</span>
      </Link>
    )
  }

  const title = t('road.title')
    .replace('{came}', String(Math.min(came, need)))
    .replace('{need}', String(need))

  return (
    <section className="road" aria-label={title}>
      <b>{title}</b>
      <Bar done={state === 'READY'} label={title} share={came / need} />
      {state === 'READY' ? (
        <>
          <p>{t('road.ready')}</p>
          <Link className="road__action" to="/partner">
            {t('road.action')}
          </Link>
        </>
      ) : (
        <p>{t('road.left').replace('{n}', String(Math.max(1, need - came)))}</p>
      )}
    </section>
  )
}
