import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import type { CatalogItem } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import { useCreateCatalogItem, useUpdateCatalogItem, useUploadPicture } from '../hooks'
import { BLANK_ITEM, fromItemDraft, ITEM_PROBLEM, toItemDraft } from '../item-draft'
import type { ItemDraft } from '../item-draft'

/**
 * Позиция витрины: новая или «Изменить». Форма одна — поля и правила те же.
 *
 * ФОТО — ФАЙЛОМ ИЛИ ССЫЛКОЙ. До 16.12.2026 была только ссылка, и наград с фото почти не было:
 * взять её владельцу негде. У гостя фото обрезается по центру, поэтому блюдо — в середину.
 */
export function ItemForm({
  item,
  sortOrder,
  onDone,
}: {
  /** null — новая позиция. */
  item: CatalogItem | null
  sortOrder: number
  onDone: () => void
}): ReactElement {
  const t = useT()
  const create = useCreateCatalogItem()
  const update = useUpdateCatalogItem()
  const upload = useUploadPicture()
  const [draft, setDraft] = useState<ItemDraft>(item === null ? BLANK_ITEM : toItemDraft(item))
  const [touched, setTouched] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const checked = fromItemDraft(draft, sortOrder)
  const saving = create.isPending || update.isPending
  const failure = create.error ?? update.error ?? upload.error

  // «Изменить» нажимают внизу списка, а форма вверху страницы.
  useEffect(() => {
    if (item !== null) {
      form.current?.scrollIntoView({ block: 'start' })
      form.current?.querySelector('input')?.focus({ preventScroll: true })
    }
  }, [item])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setTouched(true)

    if (!checked.ok || saving) {
      return
    }

    if (item === null) {
      create.mutate(checked.input, {
        onSuccess: () => {
          setDraft(BLANK_ITEM)
          setTouched(false)
        },
      })
      return
    }

    // Место в витрине форма не меняет.
    const { name, description, priceMinor, pointsPrice, imageUrl } = checked.input
    update.mutate(
      { id: item.id, input: { name, description, priceMinor, pointsPrice, imageUrl } },
      { onSuccess: onDone },
    )
  }

  const pick = (file: File | undefined): void => {
    if (file === undefined) {
      return
    }
    upload.mutate(file, {
      onSuccess: (url) => {
        if (url !== null) {
          setDraft((now) => ({ ...now, imageUrl: url }))
        }
      },
    })
  }

  return (
    <form className="panel" ref={form} aria-labelledby="catalog-form" onSubmit={submit}>
      <h2 className="panel__title" id="catalog-form">
        {item === null ? t('catalog.add') : fill(t('catalog.editing'), { name: item.name })}
      </h2>

      <div className="field">
        <label className="field__label" htmlFor="catalog-name">
          {t('catalog.field.name')}
        </label>
        <input
          className="field__input"
          id="catalog-name"
          maxLength={120}
          type="text"
          value={draft.name}
          onChange={(event) => {
            setDraft({ ...draft, name: event.target.value })
          }}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor="catalog-description">
          {t('catalog.field.description')}
        </label>
        <textarea
          className="field__input review-card__textarea"
          id="catalog-description"
          maxLength={500}
          rows={2}
          value={draft.description}
          onChange={(event) => {
            setDraft({ ...draft, description: event.target.value })
          }}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor="catalog-price">
          {t('catalog.field.price')}
        </label>
        <input
          className="field__input"
          id="catalog-price"
          inputMode="decimal"
          type="text"
          value={draft.priceBaht}
          onChange={(event) => {
            setDraft({ ...draft, priceBaht: event.target.value })
          }}
        />
        <p className="field__hint">{t('catalog.field.priceHint')}</p>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="catalog-points">
          {t('catalog.field.points')}
        </label>
        <input
          className="field__input"
          id="catalog-points"
          inputMode="numeric"
          type="text"
          value={draft.points}
          onChange={(event) => {
            setDraft({ ...draft, points: event.target.value.replace(/\D/g, '') })
          }}
        />
        <p className="field__hint">{t('catalog.field.pointsHint')}</p>
      </div>

      <div className="field">
        <span className="field__label">{t('catalog.field.photo')}</span>
        <div className="catalog-photo">
          {draft.imageUrl === '' ? null : (
            <img alt="" className="catalog-photo__image" src={draft.imageUrl} />
          )}
          <label className="button button--primary brand__pick">
            {t(
              upload.isPending
                ? 'catalog.photo.loading'
                : draft.imageUrl === ''
                  ? 'brand.upload'
                  : 'brand.replace',
            )}
            <input
              accept="image/png,image/jpeg,image/webp"
              aria-label={t('catalog.field.photo')}
              className="visually-hidden"
              disabled={upload.isPending}
              type="file"
              onChange={(event) => {
                pick(event.target.files?.[0])
                // Тот же файл второй раз — тоже событие.
                event.target.value = ''
              }}
            />
          </label>
          {draft.imageUrl === '' ? null : (
            <button
              className="button"
              type="button"
              onClick={() => {
                setDraft({ ...draft, imageUrl: '' })
              }}
            >
              {t('brand.remove')}
            </button>
          )}
        </div>
        <p className="field__hint">{t('catalog.field.photoHint')}</p>
        {upload.isSuccess && upload.data === null ? (
          <p className="state__hint state__hint--error" role="alert">
            {t('brand.invalid')}
          </p>
        ) : null}
      </div>

      <div className="field">
        <label className="field__label" htmlFor="catalog-image">
          {t('catalog.field.image')}
        </label>
        <input
          className="field__input"
          id="catalog-image"
          maxLength={500}
          placeholder="https://"
          type="url"
          value={draft.imageUrl}
          onChange={(event) => {
            setDraft({ ...draft, imageUrl: event.target.value })
          }}
        />
      </div>

      <div className="save-bar">
        {touched && !checked.ok ? (
          <p className="state__hint state__hint--error" role="status">
            {t(ITEM_PROBLEM[checked.problem])}
          </p>
        ) : failure !== null ? (
          <p className="state__hint state__hint--error" role="alert">
            {failure.message}
          </p>
        ) : null}
        {item === null ? null : (
          <button className="button" type="button" onClick={onDone}>
            {t('catalog.cancel')}
          </button>
        )}
        <button
          className="button button--primary"
          disabled={saving || upload.isPending}
          type="submit"
        >
          {saving ? t('common.saving') : t(item === null ? 'catalog.create' : 'catalog.save')}
        </button>
      </div>
    </form>
  )
}
