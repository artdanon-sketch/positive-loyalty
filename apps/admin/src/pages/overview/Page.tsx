import { useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { Overview, OverviewPeriod } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { useT, useTPlural } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { useNetwork } from '../../shared/network/use-network'
import { Activity } from '../visit-card/components/activity'
import { usePointsOn } from '../visit-card/hooks'
import { DaysChart } from './components/days-chart'
import { ErrorState } from './components/error-state'
import { HoursChart } from './components/hours-chart'
import { LoadingState } from './components/loading-state'
import { ConnectAppLink, HowLink, NetworkEnds } from './components/overview-links'
import { OverviewFacts, PointsHeld } from './components/overview-facts'
import { PeriodSummary } from './components/period-summary'
import { RecentFeed } from './components/recent-feed'
import { SetupLine } from './components/setup-line'
import { TodoList } from './components/todo-list'
import { VenueRows } from './components/venue-rows'
import {
  OVERVIEW_KEY,
  OVERVIEW_PERIODS,
  useDashboard,
  useNetworkOverview,
  useVenueOverview,
} from './hooks'
import { useLiveFeed } from './use-live-feed'

/**
 * Экран «Обзор» — `/` (docs/03, раздел 2). Вид «День», 25.12.2026; первый экран — всегда
 * статистика, 26.12.2026.
 *
 * Владелец сети видит все заведения сразу, остальные — своё. Покупок ещё не было —
 * нули и последние события, а не стена инструкций: незавершённое — одной строкой.
 */
export function OverviewPage(): ReactElement {
  const network = useNetwork()

  if (network.isPending) {
    return (
      <section className="page overview">
        <LoadingState />
      </section>
    )
  }

  return network.showsAll ? <NetworkOverview /> : <OneVenueOverview />
}

function OneVenueOverview(): ReactElement {
  return usePointsOn() ? <VenueOverview /> : <VisitsOverview />
}

/** Заведение без баллов: чеков у него нет, и шесть чисел о них были бы нулями навсегда. */
function VisitsOverview(): ReactElement {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const query = useVenueOverview('today')
  const dashboard = useDashboard('30d')

  return (
    <section className="page overview" data-quiet-update="">
      <header className="page__head">
        <h1 className="page__title overview__headline">{t('overview.title')}</h1>
        {query.data === undefined ? null : (
          <p className="page__subtitle">
            {fill(t('overview.totalGuests'), { n: query.data.totalGuests })}
          </p>
        )}
      </header>
      <NetworkEnds />
      <TodoList advice={dashboard.data?.advice ?? []} points={false} />
      {isOwner ? <SetupLine /> : null}
      <Activity />
      <ConnectAppLink />
    </section>
  )
}

function NetworkOverview(): ReactElement {
  const t = useT()
  const [period, setPeriod] = useState<OverviewPeriod>('today')
  const query = useNetworkOverview(period)

  return (
    <OverviewLayout
      query={query}
      period={period}
      onPeriod={setPeriod}
      subtitle={(data) =>
        fill(t('overview.network.subtitle'), {
          venues: data.venues.map((venue) => venue.brandName).join(', '),
        })
      }
    >
      {(data) => (
        <>
          <div className="overview__part overview__part--start">
            <NetworkEnds />
            <VenueRows venues={data.venues} />
            <PointsHeld points={data.pointsHeld} />
            <HowLink />
            <ConnectAppLink />
          </div>
          <div className="overview__part overview__part--charts">
            <DaysChart days={data.days} />
          </div>
          <div className="overview__part overview__part--feed">
            <RecentFeed events={data.events} status="polling" />
          </div>
        </>
      )}
    </OverviewLayout>
  )
}

function VenueOverview(): ReactElement {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const [period, setPeriod] = useState<OverviewPeriod>('today')
  const query = useVenueOverview(period)
  // Советы, часы и сравнение — за тот же срок, что и график: у «Сегодня» это неделя.
  const dashboard = useDashboard(period === '30d' ? '30d' : '7d')
  const feed = useLiveFeed(query.isSuccess)
  useRefreshOn(feed.events[0]?.id)

  return (
    <OverviewLayout
      query={query}
      period={period}
      onPeriod={setPeriod}
      subtitle={(data) => fill(t('overview.totalGuests'), { n: data.totalGuests })}
    >
      {(data) => (
        <>
          <div className="overview__part overview__part--start">
            <NetworkEnds />
            <TodoList advice={dashboard.data?.advice ?? []} />
            {isOwner ? <SetupLine /> : null}
            <PointsHeld points={data.pointsHeld} />
            {/* Ставки программы — у владельца, менеджеру страница ответила бы отказом. */}
            {isOwner ? <HowLink /> : null}
            <ConnectAppLink />
          </div>
          <div className="overview__part overview__part--charts">
            <DaysChart
              days={data.days}
              isPartial={dashboard.data?.isPartialPeriod}
              summary={
                dashboard.data === undefined || dashboard.data.isEmpty ? null : (
                  <PeriodSummary data={dashboard.data} />
                )
              }
            />
            {dashboard.data === undefined || dashboard.data.isEmpty ? null : (
              <HoursChart hourly={dashboard.data.hourly} advice={dashboard.data.advice} />
            )}
          </div>
          <div className="overview__part overview__part--feed">
            <RecentFeed events={data.events} status={feed.isConnected ? 'live' : 'reconnecting'} />
          </div>
        </>
      )}
    </OverviewLayout>
  )
}

/** Общее у сети и заведения: ответ заголовком, период, шесть чисел. */
function OverviewLayout({
  query,
  period,
  onPeriod,
  subtitle,
  children,
}: {
  query: UseQueryResult<Overview, Error>
  period: OverviewPeriod
  onPeriod: (next: OverviewPeriod) => void
  subtitle: (data: Overview) => string
  children: (data: Overview) => ReactNode
}): ReactElement {
  const t = useT()
  const { data } = query

  return (
    // data-quiet-update: ничего не набирают и не проводят — сюда можно поставить новую сборку.
    <section className="page overview" data-quiet-update="">
      <div className="overview__top">
        <header className="page__head">
          <h1 className="page__title overview__headline">
            {data === undefined ? t('overview.title') : <Headline data={data} />}
          </h1>
          {data === undefined ? null : <p className="page__subtitle">{subtitle(data)}</p>}
        </header>
        <PeriodSwitch value={period} onChange={onPeriod} />
      </div>

      {data !== undefined ? (
        <>
          <OverviewFacts totals={data.totals} />
          <div className="overview__columns">{children(data)}</div>
        </>
      ) : query.isError ? (
        <ErrorState
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : (
        <LoadingState />
      )}
    </section>
  )
}

/** Прошло начисление — экран перечитывается сразу, а не через минуту. */
function useRefreshOn(eventId: string | undefined): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (eventId !== undefined) {
      void queryClient.invalidateQueries({ queryKey: OVERVIEW_KEY })
    }
  }, [eventId, queryClient])
}

/** «Сегодня 14 гостей, 3 из них впервые». Подпись — про тот срок, что в данных. */
function Headline({ data }: { data: Overview }): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const { guests, newGuests } = data.totals

  if (guests === 0) {
    return <>{t(HEAD_NONE[data.period])}</>
  }

  const tail =
    newGuests === 0
      ? ''
      : newGuests === guests
        ? t(newGuests === 1 ? 'overview.headline.first' : 'overview.headline.allFirst')
        : fill(t('overview.headline.someFirst'), { n: newGuests })
  const count = fill(tp('overview.guests', guests), { n: guests })

  return <>{fill(t(HEAD[data.period]), { guests: count }) + tail}</>
}

const HEAD: Readonly<Record<OverviewPeriod, TranslationKey>> = {
  today: 'overview.head.today',
  '7d': 'overview.head.7d',
  '30d': 'overview.head.30d',
}

const HEAD_NONE: Readonly<Record<OverviewPeriod, TranslationKey>> = {
  today: 'overview.none.today',
  '7d': 'overview.none.7d',
  '30d': 'overview.none.30d',
}

/** Подписи периодов — ключами словаря, а не текстом в разметке. */
const PERIOD_LABEL: Readonly<Record<OverviewPeriod, TranslationKey>> = {
  today: 'overview.period.today',
  '7d': 'overview.period.7d',
  '30d': 'overview.period.30d',
}

function PeriodSwitch({
  value,
  onChange,
}: {
  value: OverviewPeriod
  onChange: (next: OverviewPeriod) => void
}): ReactElement {
  const t = useT()

  return (
    <div className="period" role="group" aria-label={t('overview.period.label')}>
      {OVERVIEW_PERIODS.map((option) => (
        <button
          className={`period__option ${option === value ? 'period__option--on' : ''}`}
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => {
            onChange(option)
          }}
        >
          {t(PERIOD_LABEL[option])}
        </button>
      ))}
    </div>
  )
}
