import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { parseMapPoint, VenueCategory } from '@positive/contracts'
import type { MapPoint, VenuePlace } from '@positive/contracts'

import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { usePlace, useSavePlace } from '../brand-hooks'

const LABEL: Readonly<Record<VenueCategory, TranslationKey>> = {
  RUSSIAN: 'place.kind.russian',
  THAI: 'place.kind.thai',
  SUSHI: 'place.kind.sushi',
  EUROPEAN: 'place.kind.european',
  COFFEE: 'place.kind.coffee',
  BAR: 'place.kind.bar',
  FLOWERS: 'place.kind.flowers',
  MASSAGE: 'place.kind.massage',
  BEAUTY: 'place.kind.beauty',
}

const mapUrl = ({ lat, lng }: MapPoint): string =>
  `https://www.google.com/maps/search/?api=1&query=${String(lat)}%2C${String(lng)}`

/**
 * Категория и точка заведения для вкладки «Заведения» у гостя. Сохраняется сразу, как и
 * вывеска выше. Точку владелец копирует из Google Карт — координатами или длинной ссылкой.
 */
export function PlaceSettings(): ReactElement | null {
  const place = usePlace()

  if (place.data === undefined) {
    return place.isError ? (
      <p className="state__hint state__hint--error" role="alert">
        {place.error.message}
      </p>
    ) : null
  }
  return <PlaceForm place={place.data} />
}

function PlaceForm({ place }: { place: VenuePlace }): ReactElement {
  const t = useT()
  const save = useSavePlace()
  const [text, setText] = useState('')
  const typed = parseMapPoint(text)

  return (
    <div className="brand__rows">
      <div className="brand__row">
        <label className="brand__text" htmlFor="place-kind">
          <b>{t('place.kind')}</b>
          <small className="field__hint">{t('place.kindHint')}</small>
        </label>
        <select
          className="field__input place-kind"
          disabled={save.isPending}
          id="place-kind"
          value={place.category ?? ''}
          onChange={(event) => {
            const category = VenueCategory.safeParse(event.target.value)
            save.mutate({ point: place.point, category: category.data ?? null })
          }}
        >
          <option value="">{t('place.kindNone')}</option>
          {VenueCategory.options.map((kind) => (
            <option key={kind} value={kind}>
              {t(LABEL[kind])}
            </option>
          ))}
        </select>
      </div>

      <form
        className="brand__row"
        onSubmit={(event) => {
          event.preventDefault()
          if (typed !== null) {
            save.mutate(
              { category: place.category, point: typed },
              {
                onSuccess: () => {
                  setText('')
                },
              },
            )
          }
        }}
      >
        <PointLabel point={place.point}>
          <b>{t('place.point')}</b>
          <small className="field__hint">{t('place.pointHint')}</small>
        </PointLabel>
        {place.point !== null ? (
          <span className="place-point">
            <a href={mapUrl(place.point)} rel="noreferrer" target="_blank">
              {t('place.check')}
            </a>
            <button
              className="button"
              disabled={save.isPending}
              type="button"
              onClick={() => {
                save.mutate({ category: place.category, point: null })
              }}
            >
              {t('brand.remove')}
            </button>
          </span>
        ) : (
          <>
            <input
              className="field__input place-input"
              id="place-point"
              placeholder="7.953323, 98.290810"
              value={text}
              onChange={(event) => {
                setText(event.target.value)
              }}
            />
            <button
              className="button button--primary"
              disabled={typed === null || save.isPending}
              type="submit"
            >
              {t('place.save')}
            </button>
          </>
        )}
      </form>

      {text.trim() !== '' && typed === null ? (
        <p className="state__hint">{t('place.invalid')}</p>
      ) : null}
      {save.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {save.error.message}
        </p>
      ) : null}
    </div>
  )
}

/** Точка задана — поля ввода нет, и подписи не на что указывать. */
function PointLabel({
  point,
  children,
}: {
  point: MapPoint | null
  children: ReactNode
}): ReactElement {
  return point === null ? (
    <label className="brand__text" htmlFor="place-point">
      {children}
    </label>
  ) : (
    <span className="brand__text">{children}</span>
  )
}
