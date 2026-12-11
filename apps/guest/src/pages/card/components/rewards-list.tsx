import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { useGuestCatalog } from '../hooks'
import { giftPriceText, venueGifts } from '../nearest-gift'

/**
 * «За баллы» — лентой под картой заведения. docs/02, раздел 2.13 · вид A+C.
 *
 * ГЛАВНОЕ — ЦЕЛЬ, А НЕ СПИСОК. Баллы без повода копить превращаются в цифру,
 * на которую гость не смотрит. Поэтому здесь только то, что можно получить,
 * и сразу видно, на что уже хватает: цена баллами или «ещё N».
 *
 * ТОЛЬКО ВЫБРАННОЕ ЗАВЕДЕНИЕ: баллы тратятся там, где начислены, и награда
 * соседа с ценой «ещё 96» дразнила бы тем, чего здесь не взять.
 *
 * ПУСТО ИЛИ ОДНА НАГРАДА — БЛОКА НЕТ. Пустой заголовок заведению не нужен, а
 * единственная награда уже стоит выше «ближайшим подарком» — два блока подряд
 * про одно и то же (ревью вида A+C).
 *
 * Взять награду кнопкой гость пока не может: он показывает код кассиру, и
 * списание проводит касса.
 */
export function RewardsList({ membership }: { membership: WalletMembership }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const catalog = useGuestCatalog()

  const items = catalog.isSuccess ? venueGifts(catalog.data.items, membership.tenantId) : []

  if (items.length < 2) {
    return null
  }

  return (
    <section className="rewards" aria-labelledby="rewards-title">
      <div className="rewards__head">
        <h2 className="card__sectionTitle" id="rewards-title">
          {t('rewards.title')}
        </h2>
        <span className="rewards__count">
          {t('rewards.count').replace('{n}', String(items.length))}
        </span>
      </div>
      <p className="rewards__hint">{t('rewards.hint')}</p>

      <ul className="rewards__list">
        {items.map((item, index) => (
          <li
            className={item.affordable ? 'rewards__item' : 'rewards__item rewards__item--far'}
            key={item.id}
          >
            {item.imageUrl === null ? (
              <span
                className={`rewards__image rewards__image--tone-${String((index % 3) + 1)}`}
                aria-hidden="true"
              />
            ) : (
              <img alt="" className="rewards__image" loading="lazy" src={item.imageUrl} />
            )}
            <span className="rewards__name">{item.name}</span>
            <span className="rewards__price" data-numeric="">
              {giftPriceText(item, membership.points, t, format.points)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
