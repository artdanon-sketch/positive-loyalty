import type { PosGuest, PosTag } from '@positive/contracts'
import type { ReactElement } from 'react'

import { formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { GuestTags } from './guest-tags'

/** Гость перед кассиром: имя, баллы и статус крупно — их называют вслух. */
export function GuestCard({
  guest,
  points,
  tags,
}: {
  guest: PosGuest
  /** Баланс из последнего расчёта: он свежее найденного с гостем. */
  points: number
  tags: readonly PosTag[]
}): ReactElement {
  const t = useT()

  return (
    <div className="till-card">
      <div className="till-card__head">
        <b className="till-card__name">{guest.displayName ?? t('pos.guest.noName')}</b>
        {guest.tier === null ? null : <span className="till-card__tier">★ {guest.tier.name}</span>}
      </div>
      <p className="till-card__points">
        <b>{formatPoints(points)}</b> {t('pos.points.word')}
      </p>
      {/* Выбор гостя из приложения — вопроса «копите или тратите?» больше нет. Поля нет — сервер старше.
          Контрольная группа не копит, но накопленное тратит: ей — только «тратит». */}
      {guest.pointsIntent === undefined ||
      (guest.isControlGroup && guest.pointsIntent !== 'SPEND') ? null : (
        <p className="till-card__choice" data-spend={guest.pointsIntent === 'SPEND' || undefined}>
          {t(
            guest.pointsIntent === 'SPEND'
              ? 'pos.guest.spends'
              : guest.pointsIntent === 'SAVE'
                ? 'pos.guest.saves'
                : 'pos.guest.noChoice',
          )}
        </p>
      )}
      <p className="till-card__meta">
        {guest.isNew ? t('pos.guest.new') : `${t('pos.guest.visits')} ${guest.visitsTotal}`}
        {guest.isControlGroup ? ` · ${t('pos.guest.control')}` : ''}
      </p>
      <GuestTags available={tags} guest={guest} />
    </div>
  )
}
