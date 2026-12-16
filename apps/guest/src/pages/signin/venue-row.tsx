import type { ReactElement } from 'react'
import { VenueShowcase } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'

import { apiRequest } from '../../shared/api/api-client'
import { VenueFace } from '../../shared/venue/venue-face'

const SHOWN = 3

/**
 * Чьи это баллы: плитки заведений над входом без ссылки. Настоящие и только те, что включили
 * показ в приложении. Нет ответа — пустое место того же роста: экран не прыгает.
 */
export function VenueRow(): ReactElement {
  const { data } = useQuery({
    queryKey: ['venue-showcase'],
    queryFn: () => apiRequest('/venues/showcase', VenueShowcase),
    retry: false,
    staleTime: Infinity,
  })

  return (
    <div className="gate__row">
      {(data?.items ?? []).slice(0, SHOWN).map((venue) => (
        <VenueFace
          key={venue.tenantId}
          className="gate__tile"
          brand={{ ...venue.brand, cover: null }}
          name={venue.brandName}
          tenantId={venue.tenantId}
        />
      ))}
    </div>
  )
}
