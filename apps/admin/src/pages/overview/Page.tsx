import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { AdminDashboard, AdminToday, DashboardPeriod } from '@positive/contracts'

import { fill } from '../../shared/format/fill'
import { useT, useTPlural } from '../../shared/i18n'
import { DaysChart } from './components/days-chart'
import { EmptyState } from './components/empty-state'
import { ErrorState } from './components/error-state'
import { HoursChart } from './components/hours-chart'
import { LoadingState } from './components/loading-state'
import { PeriodSummary } from './components/period-summary'
import { RecentFeed } from './components/recent-feed'
import { SetupCards } from './components/setup-cards'
import { TodayFacts } from './components/today-facts'
import { TodoList } from './components/todo-list'
import { PERIODS, RECENT_KEY, TODAY_KEY, useDashboard, useToday } from './hooks'
import { useLiveFeed } from './use-live-feed'

/**
 * Экран «Обзор» — `/` (docs/03, раздел 2). Вид «День», выбран владельцем 25.12.2026.
 *
 * «Владелец заходит на две минуты»: заголовок сам отвечает, как прошёл день, под ним
 * четыре числа, дальше — что сделать и что происходит. Графики внизу объясняют,
 * откуда взялось первое. Переключатель периода стоит у графиков: верх экрана — всегда
 * про сегодня, и кнопка «30 дней» рядом с ним обещала бы другое.
 */
export function OverviewPage(): ReactElement {
  const t = useT()
  const [period, setPeriod] = useState<DashboardPeriod>('7d')
  const query = useDashboard(period)
  const today = useToday()
  const isEmpty = query.data?.isEmpty === true

  // Поток открывается, только когда есть что показывать рядом: в первый день лента
  // висела бы пустой над чеклистом и мешала.
  const feed = useLiveFeed(query.data !== undefined && !isEmpty)
  useRefreshOn(feed.events[0]?.id)

  return (
    <section className="page overview">
      <header className="page__head">
        <h1 className="page__title overview__headline">
          <Headline today={today.data} series={query.data?.series} />
        </h1>
        {today.data === undefined ? null : (
          <p className="page__subtitle">
            {fill(t('today.totalGuests'), { n: today.data.totalGuests })}
            {today.data.newGuests === 0
              ? null
              : `, ${fill(t('today.newGuests'), { n: today.data.newGuests })}`}
          </p>
        )}
      </header>

      {/* Первый день: ни одной покупки за всё время — вместо строки нулей чеклист ниже. */}
      {today.data === undefined || isEmpty ? null : (
        <TodayFacts today={today.data} liability={query.data?.pointsLiability.value} />
      )}

      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <>
          <ErrorState
            onRetry={() => {
              void query.refetch()
            }}
          />
          <SetupCards />
        </>
      ) : isEmpty ? (
        <>
          <SetupCards />
          <EmptyState />
        </>
      ) : (
        <div className="overview__columns">
          <div className="overview__main">
            <TodoList advice={query.data.advice} />
            <SetupCards />
            <DaysChart
              days={query.data.series}
              isPartial={query.data.isPartialPeriod}
              summary={<PeriodSummary data={query.data} />}
              controls={<PeriodSwitch value={period} onChange={setPeriod} />}
            />
            <HoursChart hourly={query.data.hourly} advice={query.data.advice} />
          </div>
          <div className="overview__side">
            <RecentFeed isConnected={feed.isConnected} />
          </div>
        </div>
      )}
    </section>
  )
}

/** Прошло начисление — день и лента перечитываются сразу, а не через минуту. */
function useRefreshOn(eventId: string | undefined): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (eventId !== undefined) {
      void queryClient.invalidateQueries({ queryKey: RECENT_KEY })
      void queryClient.invalidateQueries({ queryKey: TODAY_KEY })
    }
  }, [eventId, queryClient])
}

/**
 * «Сегодня 38 гостей, 7 из них впервые».
 *
 * «Впервые» — пришедшие в первый раз (сегодняшний столбец графика), а не вступившие
 * в программу: вступить можно и без покупки. Столбца за сегодня ещё нет — хвоста нет.
 */
function Headline({
  today,
  series,
}: {
  today: AdminToday | undefined
  series: AdminDashboard['series'] | undefined
}): ReactElement {
  const t = useT()
  const tp = useTPlural()

  if (today === undefined) {
    return <>{t('overview.title')}</>
  }

  if (today.buyers === 0) {
    return <>{t('overview.headline.none')}</>
  }

  const fresh = Math.min(series?.find((day) => day.date === today.date)?.new ?? 0, today.buyers)
  const tail =
    fresh === 0
      ? ''
      : fresh === today.buyers
        ? t(fresh === 1 ? 'overview.headline.first' : 'overview.headline.allFirst')
        : fill(t('overview.headline.someFirst'), { n: fresh })

  return <>{fill(tp('overview.headline', today.buyers), { n: today.buyers }) + tail}</>
}

function PeriodSwitch({
  value,
  onChange,
}: {
  value: DashboardPeriod
  onChange: (next: DashboardPeriod) => void
}): ReactElement {
  const t = useT()

  return (
    <div className="period" role="group" aria-label={t('overview.period.label')}>
      {PERIODS.map((option) => (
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

/** Подписи периодов — ключами словаря, а не текстом в разметке. */
const PERIOD_LABEL = {
  '7d': 'overview.period.7d',
  '30d': 'overview.period.30d',
  '90d': 'overview.period.90d',
} as const
