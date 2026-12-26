import { useLocation } from 'react-router-dom'

import { filtersFromParams, hasFilters } from '../pages/guests/filters'
import { useNetwork } from '../shared/network/use-network'

/** «Опросы» — вкладка «Общения», а не свой раздел; отзывы и переписка у каждого заведения свои. */
export const isSurveys = (pathname: string, search: string): boolean =>
  pathname.startsWith('/reviews/surveys/') ||
  (pathname === '/reviews' && new URLSearchParams(search).get('tab') === 'surveys')

/** Экран умеет показать сеть целиком? */
export const isNetworkPlace = (pathname: string, search: string): boolean =>
  pathname === '/' || pathname === '/guests' || isSurveys(pathname, search)

/**
 * Этот экран показывает все заведения сразу? Срезы гостей («давно не были», сегменты
 * отчётов) считаются по одному заведению — ссылка на такой срез открывает его.
 */
export function useShowsAllHere(): boolean {
  const { showsAll } = useNetwork()
  const { pathname, search } = useLocation()

  return (
    showsAll &&
    isNetworkPlace(pathname, search) &&
    !hasFilters(filtersFromParams(new URLSearchParams(search)))
  )
}
