import type { ReactElement } from 'react'

import type { VenueKind } from '../venue-kind'

const FOOD = 'M7 3.5v6.5a2.5 2.5 0 0 0 5 0V3.5M9.5 3.5v17M17 20.5v-17c-2 1-3 3.5-3 6.5s1 4 3 4'
const SPA =
  'M12 20c-4.5 0-8-2.5-9-7 3 0 5 .8 6.5 2.5M12 20c4.5 0 8-2.5 9-7-3 0-5 .8-6.5 2.5M12 20c-3-3-3.5-9 0-14 3.5 5 3 11 0 14z'

/** Рисунок категории одной линией — как значки нижнего меню. */
const PATHS: Readonly<Record<VenueKind, string>> = {
  RUSSIAN: FOOD,
  THAI: 'M3.5 11.5h17a8.5 8.5 0 0 1-5 7.5h-7a8.5 8.5 0 0 1-5-7.5zM13 11.5l5.5-8M9.5 11.5 12 4',
  // Ролл: срез с начинкой сверху.
  SUSHI:
    'M4 9c0-2.2 3.6-4 8-4s8 1.8 8 4-3.6 4-8 4-8-1.8-8-4zM4 9v6c0 2.2 3.6 4 8 4s8-1.8 8-4V9M9.2 9c0-.8 1.2-1.4 2.8-1.400s2.800.6 2.8 1.4-1.2 1.4-2.8 1.400S9.2 9.8 9.2 9z',
  EUROPEAN: FOOD,
  RESTAURANT: FOOD,
  COFFEE:
    'M5 9.5h11.5v5.5a4.5 4.5 0 0 1-4.5 4.5h-2.5A4.5 4.5 0 0 1 5 15zM16.5 11h1.5a2.5 2.5 0 0 1 0 5h-1.7M8.5 3.5v2.5M12.5 3.5v2.5',
  BAR: 'M4.5 4.5h15L12 13zM12 13v7M8 20h8M7.5 8h9',
  MASSAGE: SPA,
  BEAUTY:
    'M11 4c.8 4.7 2.3 6.2 7 7-4.7.8-6.2 2.3-7 7-.8-4.7-2.3-6.2-7-7 4.7-.8 6.2-2.3 7-7zM18.5 15.5c.3 1.7.8 2.2 2.5 2.5-1.7.3-2.2.8-2.5 2.5-.3-1.7-.8-2.2-2.5-2.5 1.7-.3 2.2-.8 2.5-2.5z',
  SPA,
  FLOWERS:
    'M12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 8.5c-2-2.5-1-5 0-5s2 2.5 0 5zM10.2 9.7c-3 .9-5-.8-4.7-1.8.4-1 3-1 4.7 1.8zM13.8 9.7c3 .9 5-.8 4.7-1.8-.4-1-3-1-4.7 1.8zM10.8 12.1c-.1 3.1-2.5 4.2-3.3 3.6-.8-.7.2-3.1 3.3-3.6zM13.2 12.1c.1 3.1 2.5 4.2 3.3 3.6.8-.7-.2-3.1-3.3-3.6zM12 12.5v8',
  RETAIL: 'M5 8.5h14l-1 11.5H6zM8.5 8.5V7a3.5 3.5 0 0 1 7 0v1.5',
  RENTAL: 'M8 18.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM11 11.5 19 3.5M15.5 7l3 3',
  OTHER: 'M4.5 10v9.5h15V10M3.5 10 5 4.5h14L20.5 10zM10 19.5v-5h4v5',
}

export function KindIcon({ kind }: { kind: VenueKind }): ReactElement {
  return (
    <svg aria-hidden="true" className="icon" viewBox="0 0 24 24">
      <path
        d={PATHS[kind]}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  )
}
