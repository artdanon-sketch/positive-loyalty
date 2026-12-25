import { useLocation } from 'react-router-dom'

import { filtersFromParams, hasFilters } from '../pages/guests/filters'
import { useNetwork } from '../shared/network/use-network'

/** Разделы, которые умеют показать сеть целиком. */
const NETWORK_PATHS: ReadonlySet<string> = new Set(['/', '/guests'])

/**
 * Этот экран показывает все заведения сразу? Срезы гостей («давно не были», сегменты
 * отчётов) считаются по одному заведению — ссылка на такой срез открывает его.
 */
export function useShowsAllHere(): boolean {
  const { showsAll } = useNetwork()
  const { pathname, search } = useLocation()

  return (
    showsAll &&
    NETWORK_PATHS.has(pathname) &&
    !hasFilters(filtersFromParams(new URLSearchParams(search)))
  )
}
