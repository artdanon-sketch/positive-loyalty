import { useState } from 'react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { inkOn, type VenueBrand } from '@positive/contracts'

import { nameInitial, toneStyle, venueTone } from '../../pages/card/venue-tone'
import { getApiUrl } from '../config/api-url'

const src = (path: string): string => `${getApiUrl()}${path}`

/**
 * Лицо заведения: шапка первого экрана и главной. Владелец 16.12.2026 утвердил макеты, где
 * гость сначала видит заведение.
 *
 * ФОТО есть — оно во всю шапку, логотип в углу. Только логотип — он по центру на своём цвете.
 * Ничего — монограмма (вариант В, 23.12.2026): название крупно у нижнего края и большая буква
 * водяным знаком на тоне заведения, тот же тон, что у его карты и значков.
 *
 * ЛОГОТИП НЕ ПРЯМОУГОЛЬНИКОМ: ровный фон (BLEND) растворяется в шапке того же цвета, пёстрый
 * (TILE) — плитка со скруглением. Край определяет бэк-офис при загрузке.
 */
export function VenueFace({
  tenantId,
  name,
  brand,
  className = '',
  children,
}: {
  tenantId: string
  name: string
  /** undefined — сервер старше страницы или ответа ещё нет. */
  brand: VenueBrand | undefined
  className?: string
  /** Поверх шапки: выбор заведения, колокольчик. */
  children?: ReactNode
}): ReactElement {
  const color = brand?.color ?? null
  // Картинка не открылась — как будто её нет: шапка с названием, а не битый значок.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const whole = <T extends { path: string }>(image: T | null | undefined): T | null =>
    image == null || broken.has(image.path) ? null : image
  const onError = (path: string) => (): void => {
    setBroken((paths) => new Set(paths).add(path))
  }
  const logo = whole(brand?.logo)
  const cover = whole(brand?.cover)
  const style = {
    ...toneStyle(venueTone(tenantId)),
    ...(color === null ? {} : { '--tone': color }),
  } as CSSProperties

  return (
    <div
      className={`venue-face${logo === null && cover === null ? ' venue-face--named' : ''} ${className}`}
      data-ink={color === null ? 'light' : inkOn(color)}
      style={style}
    >
      {cover === null ? null : (
        <img
          alt=""
          className="venue-face__cover"
          src={src(cover.path)}
          onError={onError(cover.path)}
        />
      )}
      {logo !== null ? (
        <img
          alt={name}
          className={`venue-face__logo venue-face__logo--${logo.edge.toLowerCase()}${
            cover === null ? '' : ' venue-face__logo--corner'
          }`}
          src={src(logo.path)}
          onError={onError(logo.path)}
        />
      ) : cover === null ? (
        <>
          <span className="venue-face__mark" aria-hidden="true">
            {nameInitial(name)}
          </span>
          <b className="venue-face__name">{name}</b>
        </>
      ) : null}
      {children}
    </div>
  )
}
