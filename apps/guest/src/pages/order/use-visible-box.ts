import { useEffect, useState } from 'react'

export interface VisibleBox {
  readonly top: number
  readonly height: number
  /** Во сколько раз увеличен сайт: он свёрстан под телефон шириной 360. */
  readonly zoom: number
}

const SITE_WIDTH = 360
const PHONE_MAX = 560

/**
 * Отдельно открытый сайт сам увеличивает себя на телефоне шире 360 (`meta viewport`), во фрейме
 * это не действует — увеличиваем фрейм мы. Те же границы, что в `src/head.html` сайта.
 */
export const siteZoom = (width: number): number =>
  width > SITE_WIDTH + 4 && width <= PHONE_MAX ? width / SITE_WIDTH : 1

function measure(): VisibleBox {
  const view = window.visualViewport
  const zoom = siteZoom(document.documentElement.clientWidth || window.innerWidth)
  // Гость растянул страницу пальцами — видимая часть меньше экрана, но экран прежний.
  return view === null || view === undefined || Math.abs(view.scale - 1) > 0.01
    ? { top: 0, height: window.innerHeight, zoom }
    : { top: view.offsetTop, height: view.height, zoom }
}

/**
 * Видимая часть экрана без клавиатуры. Фрейм сам не сжимается, и клавиатура закрывала бы поля
 * адреса и телефона: сайт о ней ничего не знает.
 */
export function useVisibleBox(): VisibleBox {
  const [box, setBox] = useState(measure)

  useEffect(() => {
    const update = (): void => {
      setBox((was) => {
        const now = measure()
        return was.top === now.top && was.height === now.height && was.zoom === now.zoom ? was : now
      })
    }
    const view = window.visualViewport
    view?.addEventListener('resize', update)
    view?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      view?.removeEventListener('resize', update)
      view?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  return box
}
