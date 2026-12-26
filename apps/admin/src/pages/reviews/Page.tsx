import { useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { DashboardPeriod } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { useT } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { PERIODS } from '../overview/hooks'
import { SurveysView } from '../surveys/components/surveys-view'
import { isClosed, useSurveys } from '../surveys/hooks'
import { AutomationView } from './components/automation-view'
import { BroadcastsView } from './components/broadcasts-view'
import { DialogsView } from './components/dialogs-view'
import { ReviewCard } from './components/review-card'
import { NewsView } from './components/news-view'
import { ReviewSummaryView } from './components/review-summary'
import { filtersFromParams, REVIEWS_PAGE, writeFilters } from './filters'
import type { ReviewAnswered, ReviewFilters } from './filters'
import { useDialogsUnread } from './dialogs-hooks'
import { useReviews } from './hooks'

/**
 * Экран «Отзывы» — `/reviews`. docs/03 · docs/11, У10.
 *
 * Сводка сверху, список ниже, ответ — прямо в карточке отзыва. Фильтры по оценке
 * и ответу живут в адресе, период — как в отчётах, месяц по умолчанию.
 *
 * Отдельный пункт меню, а не вкладка «Гостей»: на отзывы отвечают каждый день,
 * и путь к ним должен быть в один клик.
 */

const PERIOD_LABEL: Readonly<Record<DashboardPeriod, TranslationKey>> = {
  '7d': 'overview.period.7d',
  '30d': 'overview.period.30d',
  '90d': 'overview.period.90d',
}

const RATING_OPTIONS = [null, 5, 4, 3, 2, 1] as const

const ANSWERED_OPTIONS: ReadonlyArray<{ value: ReviewAnswered | null; label: TranslationKey }> = [
  { value: null, label: 'reviews.filter.all' },
  { value: 'no', label: 'reviews.filter.unanswered' },
  { value: 'yes', label: 'reviews.filter.answered' },
]

type CommunicationTab = 'reviews' | 'messages' | 'news' | 'broadcasts' | 'surveys' | 'automation'

const COMMUNICATION_TABS: ReadonlyArray<{ value: CommunicationTab; label: TranslationKey }> = [
  { value: 'reviews', label: 'communication.tab.reviews' },
  { value: 'messages', label: 'communication.tab.messages' },
  { value: 'news', label: 'communication.tab.news' },
  { value: 'broadcasts', label: 'communication.tab.broadcasts' },
  { value: 'surveys', label: 'communication.tab.surveys' },
  { value: 'automation', label: 'communication.tab.automation' },
]

/**
 * Вкладка из адреса: ссылку на переписку можно переслать так же, как на новости.
 *
 * Рассылки и автосценарии — только владельцу: сервер всё равно откажет менеджеру,
 * а вкладка, которая всегда отвечает «нельзя», — это обещание, которое мы не держим.
 * Опросы готовит и менеджер; пока раздел закрыт на сервере, вкладки нет ни у кого.
 */
const isTabOpen = (tab: CommunicationTab, isOwner: boolean, hasSurveys: boolean): boolean =>
  tab === 'broadcasts' || tab === 'automation' ? isOwner : tab !== 'surveys' || hasSurveys

export function ReviewsPage(): ReactElement {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const surveys = useSurveys()
  const wanted = params.get('tab')
  const tabs = COMMUNICATION_TABS.filter((option) =>
    isTabOpen(
      option.value,
      isOwner,
      // Открыли по ссылке — ждём ответа на вкладке, а не мелькаем отзывами.
      surveys.data !== undefined || (wanted === 'surveys' && !isClosed(surveys.error)),
    ),
  )
  const tab = tabs.find((option) => option.value === wanted)?.value ?? 'reviews'
  const filters = filtersFromParams(params)
  const unread = useDialogsUnread()
  const [period, setPeriod] = useState<DashboardPeriod>(
    () => PERIODS.find((item) => item === params.get('period')) ?? '30d',
  )

  // Страница сбрасывается, когда меняются период или фильтры: вторая страница
  // «двоек» не имеет отношения ко второй странице всех отзывов.
  const pageKey = `${period}|${String(filters.rating)}|${String(filters.answered)}`
  const [paging, setPaging] = useState({ key: pageKey, offset: 0 })
  const offset = paging.key === pageKey ? paging.offset : 0
  const reviews = useReviews(period, filters, offset)

  const setFilters = (next: ReviewFilters): void => {
    setParams(
      (previous) => {
        const updated = new URLSearchParams(previous)
        writeFilters(updated, next)
        return updated
      },
      { replace: true },
    )
  }

  const chip = (on: boolean): string =>
    on ? 'chip chip--good filter-chip' : 'chip chip--neutral filter-chip'

  return (
    <section className="page">
      <header className="page__head page__head--split">
        <div>
          <h1 className="page__title">{t('communication.title')}</h1>
          <p className="page__subtitle">{t('communication.subtitle')}</p>
        </div>

        {tab === 'reviews' ? (
          <div className="period" role="group" aria-label={t('overview.period.label')}>
            {PERIODS.map((option) => (
              <button
                className={`period__option ${option === period ? 'period__option--on' : ''}`}
                key={option}
                type="button"
                aria-pressed={option === period}
                onClick={() => {
                  setPeriod(option)
                }}
              >
                {t(PERIOD_LABEL[option])}
              </button>
            ))}
          </div>
        ) : tab === 'surveys' ? (
          <Link className="button button--primary" to="/reviews/surveys/new">
            {t('surveys.create')}
          </Link>
        ) : null}
      </header>

      <div className="tabs" role="tablist" aria-label={t('communication.tabs.label')}>
        {tabs.map((option) => (
          <button
            key={option.value}
            className={option.value === tab ? 'tabs__tab tabs__tab--on' : 'tabs__tab'}
            type="button"
            role="tab"
            aria-selected={option.value === tab}
            onClick={() => {
              setParams(option.value === 'reviews' ? {} : { tab: option.value }, {
                replace: true,
              })
            }}
          >
            {t(option.label)}
            {option.value === 'messages' && unread > 0 ? (
              <span className="count-badge" aria-label={fill(t('dialogs.unread'), { n: unread })}>
                {unread}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === 'news' ? (
        <NewsView />
      ) : tab === 'broadcasts' ? (
        <BroadcastsView />
      ) : tab === 'surveys' ? (
        <SurveysView surveys={surveys} />
      ) : tab === 'automation' ? (
        <AutomationView />
      ) : tab === 'messages' ? (
        <DialogsView />
      ) : reviews.isPending ? (
        <div className="state" role="status">
          <p className="state__title">{t('common.loading')}</p>
        </div>
      ) : reviews.isError ? (
        <div className="state state--error" role="alert">
          <p className="state__title">{t('common.error.title')}</p>
          <p className="state__hint">{reviews.error.message}</p>
          <button
            className="button button--primary"
            type="button"
            onClick={() => {
              void reviews.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <>
          <ReviewSummaryView summary={reviews.data.summary} />

          <div className="filter-chips" role="group" aria-label={t('reviews.filter.rating')}>
            {RATING_OPTIONS.map((rating) => (
              <button
                key={String(rating)}
                className={chip(filters.rating === rating)}
                type="button"
                aria-pressed={filters.rating === rating}
                onClick={() => {
                  setFilters({ ...filters, rating })
                }}
              >
                {rating === null ? t('reviews.filter.all') : `★ ${String(rating)}`}
              </button>
            ))}
          </div>

          <div className="filter-chips" role="group" aria-label={t('reviews.filter.answer')}>
            {ANSWERED_OPTIONS.map((option) => (
              <button
                key={String(option.value)}
                className={chip(filters.answered === option.value)}
                type="button"
                aria-pressed={filters.answered === option.value}
                onClick={() => {
                  setFilters({ ...filters, answered: option.value })
                }}
              >
                {t(option.label)}
              </button>
            ))}
          </div>

          {reviews.data.items.length === 0 ? (
            <div className="state">
              <p className="state__title">
                {t(
                  reviews.data.summary.total === 0
                    ? 'reviews.empty.title'
                    : 'reviews.empty.filtered',
                )}
              </p>
              <p className="state__hint">{t('reviews.empty.hint')}</p>
            </div>
          ) : (
            <div className="review-list">
              {reviews.data.items.map((review) => (
                <ReviewCard key={review.id} review={review} />
              ))}
            </div>
          )}

          {reviews.data.total > REVIEWS_PAGE ? (
            <div className="pager">
              <button
                className="button"
                type="button"
                disabled={offset === 0}
                onClick={() => {
                  setPaging({ key: pageKey, offset: Math.max(0, offset - REVIEWS_PAGE) })
                }}
              >
                {t('reviews.prev')}
              </button>
              <button
                className="button"
                type="button"
                disabled={offset + REVIEWS_PAGE >= reviews.data.total}
                onClick={() => {
                  setPaging({ key: pageKey, offset: offset + REVIEWS_PAGE })
                }}
              >
                {t('reviews.next')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
