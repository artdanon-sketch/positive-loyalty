import type { ReactElement } from 'react'
import { VenueShowcase } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'

import { apiRequest } from '../../shared/api/api-client'
import { VenueFace } from '../../shared/venue/venue-face'

/** Больше четырёх плиток на 320 px не встаёт без сжатия логотипов до неузнаваемых. */
const ROOM = 4

/**
 * Чьи это баллы: плитки заведений над входом без ссылки. Настоящие и только те, что включили
 * показ в приложении. Нет ответа — пустое место того же роста: экран не прыгает.
 *
 * ВСЕ, СКОЛЬКО ВЛЕЗЕТ. До 28.12.2026 стояло три: Hey Siri включила показ и вытеснила ThaiNuki
 * (владелец: «Да, поправь»). До четырёх — все; пять и больше — три плитки и «+N» четвёртой,
 * чтобы ряд не разъезжался, а гость видел, что заведений больше.
 */
export function VenueRow(): ReactElement {
  const { data } = useQuery({
    queryKey: ['venue-showcase'],
    queryFn: () => apiRequest('/venues/showcase', VenueShowcase),
    retry: false,
    staleTime: Infinity,
  })
  const items = data?.items ?? []
  const shown = items.length > ROOM ? items.slice(0, ROOM - 1) : items
  const more = items.length - shown.length

  return (
    <div className="gate__row" data-count={shown.length + (more > 0 ? 1 : 0)}>
      {shown.map((venue) => (
        <VenueFace
          key={venue.tenantId}
          className="gate__tile"
          brand={{ ...venue.brand, cover: null }}
          name={venue.brandName}
          tenantId={venue.tenantId}
        />
      ))}
      {more > 0 ? (
        <div className="gate__tile gate__tile--more" data-numeric="">
          +{more}
        </div>
      ) : null}
    </div>
  )
}
