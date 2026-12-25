import { useState } from 'react'
import type { ReactElement } from 'react'
import type { CatalogItem } from '@positive/contracts'

import { fill } from '../../shared/format/fill'
import { formatBaht, formatPoints } from '../../shared/format/format'
import { SectionTabs } from '../../app/section-tabs'
import { useT } from '../../shared/i18n'
import { ItemForm } from './components/item-form'
import { useCatalog, useUpdateCatalogItem } from './hooks'

/**
 * Экран «Товары и услуги». docs/03, раздел 9.3.
 *
 * ЭТО ВИТРИНА, А НЕ СКЛАД. Остатки и поставщиков ведёт касса; здесь только то,
 * что видит гость, и цена в баллах — ради неё экран и существует.
 *
 * УДАЛЕНИЯ НЕТ, ЕСТЬ «СНЯТЬ С ВИТРИНЫ». Позиция, на которую гость когда-то
 * копил, не должна исчезать из списка владельца: иначе не разобрать ни спор,
 * ни старый заказ.
 */
export function CatalogPage(): ReactElement {
  const t = useT()
  const catalog = useCatalog()
  const update = useUpdateCatalogItem()
  // Список перечитывается — форма держит позицию, какой её начали менять.
  const [editing, setEditing] = useState<CatalogItem | null>(null)

  const priceOf = (item: CatalogItem): string => {
    const money = item.priceMinor === null ? null : formatBaht(item.priceMinor)
    const points =
      item.pointsPrice === null
        ? null
        : fill(t('catalog.pointsShort'), { amount: formatPoints(item.pointsPrice) })

    return [money, points].filter((part) => part !== null).join(' · ')
  }

  return (
    <section className="page">
      <header className="page__head">
        <h1 className="page__title">{t('catalog.title')}</h1>
        <p className="page__subtitle">{t('catalog.subtitle')}</p>
      </header>

      <SectionTabs section="offers" />

      <ItemForm
        key={editing?.id ?? 'new'}
        item={editing}
        sortOrder={catalog.data?.length ?? 0}
        onDone={() => {
          setEditing(null)
        }}
      />

      <section className="panel" aria-labelledby="catalog-list">
        <h2 className="panel__title" id="catalog-list">
          {t('catalog.list')}
        </h2>

        {catalog.isPending ? (
          <p className="state__hint" role="status">
            {t('common.loading')}
          </p>
        ) : catalog.isError ? (
          <div role="alert">
            <p className="state__hint state__hint--error">{catalog.error.message}</p>
            <button
              className="button"
              type="button"
              onClick={() => {
                void catalog.refetch()
              }}
            >
              {t('common.retry')}
            </button>
          </div>
        ) : catalog.data.length === 0 ? (
          <p className="state__hint">{t('catalog.empty')}</p>
        ) : (
          <div className="review-list">
            {catalog.data.map((item) => (
              <article className="review-card" key={item.id}>
                <header className="review-card__head">
                  {item.imageUrl === null ? null : (
                    <img
                      alt=""
                      className="catalog-photo__image catalog-photo__image--small"
                      loading="lazy"
                      src={item.imageUrl}
                    />
                  )}
                  <h3 className="review-card__title">{item.name}</h3>
                  <span className={item.isActive ? 'chip chip--good' : 'chip chip--muted'}>
                    {t(item.isActive ? 'catalog.on' : 'catalog.off')}
                  </span>
                </header>
                {item.description === '' ? null : (
                  <p className="review-card__text">{item.description}</p>
                )}
                <p className="field__hint">{priceOf(item)}</p>
                <div className="panel__actions">
                  <button
                    className="button"
                    type="button"
                    aria-label={fill(t('catalog.editItem'), { name: item.name })}
                    onClick={() => {
                      setEditing(item)
                    }}
                  >
                    {t('catalog.edit')}
                  </button>
                  <button
                    className="button"
                    disabled={update.isPending}
                    type="button"
                    onClick={() => {
                      update.mutate({ id: item.id, input: { isActive: !item.isActive } })
                    }}
                  >
                    {t(item.isActive ? 'catalog.hide' : 'catalog.show')}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
