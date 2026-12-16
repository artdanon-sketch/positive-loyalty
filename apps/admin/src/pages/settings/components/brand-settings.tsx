import { useState } from 'react'
import type { ReactElement } from 'react'
import type { BrandImageKind, VenueBrand } from '@positive/contracts'

import { getApiUrl } from '../../../shared/config/api-url'
import { useT } from '../../../shared/i18n'
import { useBrand, useChangeBrand } from '../brand-hooks'
import { prepareBrandImage } from '../brand-image'

/**
 * «Как вас видит гость»: логотип, фото и цвет шапки приложения. docs/03, раздел 9.
 *
 * СОХРАНЯЕТСЯ СРАЗУ, без кнопки: владелец выбирает картинку и тут же видит свою шапку такой,
 * какой её увидит гость. Сжимает и обрезает сам бэк-офис — просить «до 70 КБ» некого.
 */
export function BrandSettingsSection({ name }: { name: string }): ReactElement | null {
  const t = useT()
  const brand = useBrand()
  const change = useChangeBrand()
  const [invalid, setInvalid] = useState(false)

  if (brand.data === undefined) {
    return brand.isError ? (
      <p className="state__hint state__hint--error" role="alert">
        {brand.error.message}
      </p>
    ) : null
  }

  const pick = async (kind: BrandImageKind, file: File | undefined): Promise<void> => {
    if (file === undefined) {
      return
    }
    const image = await prepareBrandImage(file, kind)
    setInvalid(image === null)
    if (image !== null) {
      change.mutate({ kind, image })
    }
  }

  const { data } = brand

  return (
    <section className="brand" aria-labelledby="brand-title">
      <h3 className="brand__title" id="brand-title">
        {t('brand.title')}
      </h3>
      <p className="field__hint">{t('brand.hint')}</p>

      <BrandPreview brand={data} name={name} />

      <div className="brand__rows">
        {(['logo', 'cover'] as const).map((kind) => (
          <div className="brand__row" key={kind}>
            <span className="brand__text">
              <b>{t(kind === 'logo' ? 'brand.logo' : 'brand.cover')}</b>
              <small className="field__hint">
                {t(kind === 'logo' ? 'brand.logoHint' : 'brand.coverHint')}
              </small>
            </span>
            <label className="button button--primary brand__pick">
              {t(data[kind] === null ? 'brand.upload' : 'brand.replace')}
              <input
                accept="image/png,image/jpeg,image/webp"
                aria-label={t(kind === 'logo' ? 'brand.logo' : 'brand.cover')}
                className="visually-hidden"
                disabled={change.isPending}
                type="file"
                onChange={(event) => {
                  void pick(kind, event.target.files?.[0])
                  // Тот же файл второй раз — тоже событие.
                  event.target.value = ''
                }}
              />
            </label>
            {data[kind] === null ? null : (
              <button
                className="button"
                disabled={change.isPending}
                type="button"
                onClick={() => {
                  change.mutate({ kind, image: null })
                }}
              >
                {t('brand.remove')}
              </button>
            )}
          </div>
        ))}

        <div className="brand__row">
          <span className="brand__text">
            <b>{t('brand.color')}</b>
            <small className="field__hint">{t('brand.colorHint')}</small>
          </span>
          <input
            // Новый цвет с сервера (из логотипа) — новое начальное значение.
            key={data.color ?? 'none'}
            aria-label={t('brand.color')}
            className="brand__color"
            defaultValue={data.color ?? '#6d28d9'}
            type="color"
            onBlur={(event) => {
              if (event.target.value !== data.color) {
                change.mutate({ kind: 'color', color: event.target.value })
              }
            }}
          />
        </div>
      </div>

      {invalid || change.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {invalid ? t('brand.invalid') : change.error?.message}
        </p>
      ) : null}
    </section>
  )
}

/** Шапка, какой её увидит гость. */
function BrandPreview({ brand, name }: { brand: VenueBrand; name: string }): ReactElement {
  const src = (path: string): string => `${getApiUrl()}${path}`

  return (
    <div className="brand__preview" style={{ background: brand.color ?? 'var(--grad)' }}>
      {brand.cover === null ? null : (
        <img alt="" className="brand__cover" src={src(brand.cover.path)} />
      )}
      {brand.logo === null ? (
        brand.cover === null ? (
          <b className="brand__name">{name}</b>
        ) : null
      ) : (
        <img
          alt=""
          className={`brand__logo brand__logo--${brand.logo.edge.toLowerCase()}${
            brand.cover === null ? '' : ' brand__logo--corner'
          }`}
          src={src(brand.logo.path)}
        />
      )}
    </div>
  )
}
