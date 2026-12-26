import type { ReactElement } from 'react'
import { visitItemWords } from '@positive/contracts'
import type { GuestVisitCard } from '@positive/contracts'

import { useLocale, useT } from '../../../shared/i18n/i18n-context'

/**
 * Карточка посещений: кружки, сколько осталось и что подарят. docs/02, раздел 3.13.
 * Вид — макет maket-gost.png, 27.12.2026. Выключенную карточку показываем, только пока в ней
 * лежит подарок: копить её уже нельзя.
 */
export function VisitCard({ card }: { card: GuestVisitCard }): ReactElement | null {
  const t = useT()
  const locale = useLocale()
  const { needed, done, leader, gifts, tally, isActive } = card

  if (!isActive && gifts.length === 0) {
    return null
  }

  return (
    <>
      {isActive ? (
        <section className="visits" aria-labelledby="visits-title">
          <h2 className="visits__title" id="visits-title">
            {t('visits.title')}
          </h2>
          <p>
            {t('visits.rule')
              .replace('{next}', String(needed + 1))
              .replace('{needed}', String(needed))}
          </p>
          <div className="visits__dots" aria-hidden="true">
            {Array.from({ length: needed }, (_, index) => (
              <i key={index} data-on={index < done || undefined}>
                {index < done ? '✓' : index + 1}
              </i>
            ))}
            <i data-gift="">🎁</i>
          </div>
          <p className="visits__left">
            <span className="visually-hidden">
              {t('visits.count')
                .replace('{done}', String(done))
                .replace('{needed}', String(needed))}
              {'. '}
            </span>
            {t('visits.left').replace('{left}', String(Math.max(0, needed - done)))}
          </p>
          {leader === null ? null : (
            <p className="visits__leader">
              {t('visits.leader').replace('{name}', visitItemWords(leader, locale))}
            </p>
          )}
        </section>
      ) : null}

      {gifts.map((gift) => (
        <section className="visits-gift" key={gift.id}>
          <h2>🎁 {t('visits.gift')}</h2>
          <p className="visits-gift__name">{visitItemWords(gift.item, locale)}</p>
          <p>{t('visits.show')}</p>
        </section>
      ))}

      {isActive && tally.length > 0 ? (
        <section className="visits-tally" aria-labelledby="visits-tally">
          <h2 id="visits-tally">{t('visits.mine')}</h2>
          <p>{t('visits.most')}</p>
          <ul>
            {tally.map(({ item, count }) => (
              <li key={`${item.serviceId}:${item.optionKey}`}>
                <span>{visitItemWords(item, locale)}</span>
                <b data-numeric="">{count}</b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  )
}
