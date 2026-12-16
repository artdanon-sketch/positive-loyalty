import { useEffect, useState } from 'react'
import type { MapPoint } from '@positive/contracts'

import { isNativeApp } from '../../shared/config/platform'

/**
 * Где гость — только в памяти открытой страницы: ни в хранилище, ни в запрос, ни в журнал
 * точка не попадает. Вне хука — чтобы «Рядом со мной» пережило уход на соседнюю вкладку.
 */
let known: { readonly point: MapPoint; readonly until: number } | null = null

/** Дольше не верим: утром в Камале, днём в Раваи — а расстояния остались бы утренними. */
const KNOWN_MS = 15 * 60_000

const fresh = (): MapPoint | null =>
  known !== null && Date.now() < known.until ? known.point : null

/**
 * Умеет ли эта площадка «рядом». В APK — пока нет: старые оболочки не спрашивают разрешения у
 * Android, и кнопка молча не работала бы. Право придёт выпуском вместе с push.
 */
export const canLocate = (): boolean =>
  !isNativeApp() && typeof navigator !== 'undefined' && 'geolocation' in navigator

export type NearProblem = 'DENIED' | 'FAILED'

/** «Показать рядом». Телефон спрашиваем ТОЛЬКО по нажатию. docs/02, раздел 2.18. */
export function useNear(): {
  readonly point: MapPoint | null
  readonly asking: boolean
  readonly problem: NearProblem | null
  readonly ask: () => void
  readonly off: () => void
} {
  const [point, setPoint] = useState(fresh)
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<NearProblem | null>(null)

  const put = (next: MapPoint | null): void => {
    known = next === null ? null : { point: next, until: Date.now() + KNOWN_MS }
    setPoint(next)
  }

  // Вернулся в приложение позже — точка устарела, и «Рядом со мной» выключается само.
  useEffect(() => {
    const check = (): void => {
      setPoint(fresh())
    }
    document.addEventListener('visibilitychange', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  return {
    point,
    asking,
    problem,
    ask: () => {
      setAsking(true)
      setProblem(null)
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          setAsking(false)
          put({ lat: coords.latitude, lng: coords.longitude })
        },
        (error) => {
          setAsking(false)
          setProblem(error.code === 1 ? 'DENIED' : 'FAILED')
        },
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
      )
    },
    off: () => {
      put(null)
    },
  }
}

/** Разрешение уже дано — объяснять незачем второй раз. Браузер не отвечает — объясняем. */
export async function alreadyAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'
  } catch {
    return false
  }
}
