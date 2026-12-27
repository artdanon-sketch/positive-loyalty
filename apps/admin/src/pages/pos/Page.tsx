import type { CommitResult, PosGuest } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { useAuth } from '../../shared/auth/auth-context'
import { useT } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { DoneStep } from './components/done-step'
import { FindStep } from './components/find-step'
import { HistoryTab } from './components/history-tab'
import { InviteTab } from './components/invite-tab'
import { MarkNews } from './components/waiting-marks'
import { OfflineSaleStep, QueuedStep } from './components/offline-steps'
import { Problem } from './components/problem'
import { ProfileTab } from './components/profile-tab'
import { RecentSales } from './components/recent-sales'
import { RedeemPanel } from './components/redeem-panel'
import { SaleStep } from './components/sale-step'
import { StuckQueue } from './components/stuck-queue'
import { StuckReceipts } from './components/stuck-receipts'
import { VisitPanel, VisitStep } from './components/visit-panel'
import { usePosConfig } from './hooks'
import { posTabs } from './pos-tabs'
import type { PosTab } from './pos-tabs'
import { readRecent, withSale, withVoided, writeRecent } from './recent-sales'
import type { RecentSale } from './recent-sales'
import { useOfflineQueue } from './use-offline-queue'
import type { OfflineQueueState } from './use-offline-queue'
import { useResendMarks, useVisitCard } from './visit-hooks'

/**
 * Программа кассира. docs/03, раздел 10 — «самый ответственный» экран.
 *
 * Требование ТЗ дословно: «от нажатия „сканировать“ до подтверждения — не больше двух
 * тапов и трёх секунд». Вид утверждён владельцем 16.12.2026 («Да»):
 *
 *   • камера и поле кода или телефона — сразу, рядом;
 *   • гость, сумма и кнопки «Начислить» и «Списать» — одним экраном, с готовыми числами;
 *   • подарки гостя видны, а не спрятаны за кнопкой;
 *   • результат — число, которое кассир зачитывает вслух, и отмена под рукой.
 *
 * Цвета — те же, что у бэк-офиса (packages/ui/tokens-admin.css), плюс `--till-*` для
 * крупных кнопок. Тёплая палитра 16.12.2026 уступила синей 26.12.2026.
 */

type Stage =
  | { kind: 'FIND' }
  | { kind: 'SALE'; guest: PosGuest }
  | { kind: 'DONE'; guest: PosGuest; result: CommitResult; sale: RecentSale }
  /** Чек принят, но не ушёл: связи не было. Сумму баллов не называем — её знает сервер. */
  | { kind: 'QUEUED'; receiptId: string }
  /** Связь пропала до того, как гостя нашли: принимаем чек по телефону, вслепую. */
  | { kind: 'SALE_OFFLINE'; phone: string }

const TAB_LABEL: Readonly<Record<PosTab, TranslationKey>> = {
  sale: 'pos.tabs.sale',
  invite: 'pos.tabs.invite',
  history: 'pos.tabs.history',
  profile: 'pos.tabs.profile',
}

/**
 * Начатый чек переживает переход на другую вкладку: кассир показал QR соседу по
 * очереди — и вернулся к тому же гостю. Поэтому этап живёт здесь, а не внутри вкладки.
 */
export function PosPage(): ReactElement {
  const t = useT()
  const [stage, setStage] = useState<Stage>({ kind: 'FIND' })
  const [tab, setTab] = useState<PosTab>('sale')
  const queue = useOfflineQueue()
  const config = usePosConfig()
  const visits = useVisitCard()
  const points = visits.data?.card?.withPoints !== false
  useResendMarks()

  // Пока правила не пришли, вкладок не рисуем: иначе «Пригласить» и «История»
  // появлялись бы через секунду и сдвигали экран под пальцем.
  const tabs =
    config.data === undefined || visits.unknown === 'loading' ? null : posTabs(config.data, points)
  // Владелец выключил вкладку посреди смены — возвращаемся к чеку, а не к отказу.
  const active: PosTab = tabs?.includes(tab) === true ? tab : 'sale'

  return (
    <section className="till">
      <h1 className="sr-only">{t('pos.title')}</h1>
      <QueueBanner queue={queue} points={points} />

      <div className="till__body">
        {active === 'invite' ? (
          <InviteTab />
        ) : active === 'history' ? (
          <HistoryTab />
        ) : active === 'profile' ? (
          <ProfileTab points={points} />
        ) : (
          <SaleTab stage={stage} setStage={setStage} queue={queue} />
        )}
      </div>

      {tabs === null ? null : (
        <div className="till-tabs" role="tablist" aria-label={t('pos.tabs.label')}>
          {tabs.map((option) => (
            <button
              key={option}
              className={option === active ? 'till-tabs__tab till-tabs__tab--on' : 'till-tabs__tab'}
              type="button"
              role="tab"
              aria-selected={option === active}
              onClick={() => {
                setTab(option)
              }}
            >
              {t(TAB_LABEL[option])}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

/** «Гость»: найти → посчитать и провести → назвать результат. */
function SaleTab({
  stage,
  setStage,
  queue,
}: {
  stage: Stage
  setStage: (stage: Stage) => void
  queue: OfflineQueueState
}): ReactElement {
  const staffId = useAuth().session?.subject.staffId ?? ''
  // Просим заранее, пока ищут гостя: карточки нет или связи нет — чек идёт как обычно.
  const { data: visits, unknown, retry } = useVisitCard()
  const [own, setOwn] = useState(() => ({ staffId, items: readRecent(staffId) }))
  // Сменщик вошёл, не уходя с экрана: его список — его, чужие чеки ему не показываем.
  const recent = own.staffId === staffId ? own.items : readRecent(staffId)

  const remember = (items: readonly RecentSale[]): void => {
    setOwn({ staffId, items })
    writeRecent(staffId, items)
  }
  const onVoided = (transactionId: string): void => {
    remember(withVoided(recent, transactionId))
  }
  const toFind = (): void => {
    setStage({ kind: 'FIND' })
  }

  switch (stage.kind) {
    case 'SALE':
      // Не знаем, отмечают здесь услуги или считают чек, — сумму наугад не спрашиваем.
      if (unknown !== null) {
        return <VenueUnknown failed={unknown === 'failed'} onRetry={retry} onBack={toFind} />
      }
      if (visits?.card?.withPoints === false) {
        return (
          <VisitStep
            key={stage.guest.membershipId}
            guest={stage.guest}
            data={visits}
            onBack={toFind}
          />
        )
      }
      return (
        <SaleStep
          key={stage.guest.membershipId}
          guest={stage.guest}
          visits={
            visits === undefined || visits.card === null ? null : (
              <VisitPanel
                membershipId={stage.guest.membershipId}
                guestName={stage.guest.displayName}
                data={visits}
              />
            )
          }
          queue={queue}
          onPoints={(points) => {
            setStage({ kind: 'SALE', guest: { ...stage.guest, points } })
          }}
          onDone={(result) => {
            const sale: RecentSale = {
              transactionId: result.transactionId,
              guest: stage.guest.displayName,
              earned: result.earned,
              redeemed: result.redeemed,
              at: Date.now(),
            }
            remember(withSale(recent, sale))
            setStage({ kind: 'DONE', guest: stage.guest, result, sale })
          }}
          onQueued={(receiptId) => {
            setStage({ kind: 'QUEUED', receiptId })
          }}
          onBack={toFind}
        />
      )
    case 'SALE_OFFLINE':
      // Телефон назвали раньше, чем касса узнала, что это за заведение: ждём, а не забываем.
      if (unknown !== null || visits?.card?.withPoints === false) {
        return (
          <VenueUnknown
            failed={unknown !== 'loading'}
            known={unknown === null}
            onRetry={retry}
            onBack={toFind}
          />
        )
      }
      return (
        <OfflineSaleStep
          phone={stage.phone}
          queue={queue}
          onQueued={(receiptId) => {
            setStage({ kind: 'QUEUED', receiptId })
          }}
          onCancel={toFind}
        />
      )
    case 'QUEUED':
      return <QueuedStep receiptId={stage.receiptId} queue={queue} onNext={toFind} />
    case 'DONE':
      return (
        <DoneStep
          guest={stage.guest}
          result={stage.result}
          sale={stage.sale}
          onVoided={onVoided}
          onNext={toFind}
        />
      )
    case 'FIND':
      return (
        <>
          <MarkNews />
          <StuckReceipts />
          <StuckQueue queue={queue} />
          <FindStep
            onFound={(guest) => {
              setStage({ kind: 'SALE', guest })
            }}
            onOffline={(phone) => {
              // Без баллов чека нет, и вслепую принимать нечего: гостя без связи не найти.
              if (visits?.card?.withPoints !== false) {
                setStage({ kind: 'SALE_OFFLINE', phone })
              }
            }}
            offlineHint={visits?.card?.withPoints === false}
            aside={<RecentSales items={recent} onVoided={onVoided} />}
          />
          <RedeemPanel receipts={visits?.card?.withPoints !== false} />
        </>
      )
  }
}

function VenueUnknown({
  failed,
  known = false,
  onRetry,
  onBack,
}: {
  failed: boolean
  /** Узнали: баллов здесь нет, а гостя без связи не нашли — отметки нет. */
  known?: boolean
  onRetry: () => void
  onBack: () => void
}): ReactElement {
  const t = useT()

  return (
    <div className="till-grid">
      <div className="till-grid__side">
        <button className="till-back" type="button" onClick={onBack}>
          ← {t('pos.sale.other')}
        </button>
        {failed ? (
          <Problem title={t(known ? 'pos.visits.refused' : 'pos.visits.venueUnknown')}>
            {t(known ? 'pos.visits.findOffline' : 'login.error.network')}
            {known ? null : (
              <button
                className="till-action till-action--plain till-action--center"
                type="button"
                onClick={onRetry}
              >
                {t('common.retry')}
              </button>
            )}
          </Problem>
        ) : (
          <p role="status">{t('common.loading')}</p>
        )}
      </div>
    </div>
  )
}

/** Полоса состояния очереди: она же индикатор связи. */
function QueueBanner({
  queue,
  points,
}: {
  queue: OfflineQueueState
  /** Без баллов чеков нет — и обещать очередь чеков нечего. */
  points: boolean
}): ReactElement | null {
  const t = useT()

  if (queue.isOnline && queue.pending === 0) {
    return null
  }

  return (
    <p className={`pos__banner ${queue.isOnline ? '' : 'pos__banner--offline'}`} role="status">
      {queue.isOnline
        ? t('pos.queue.sending')
        : t(points ? 'pos.queue.offline' : 'pos.visits.noLink')}
      {queue.pending > 0 ? ` · ${t('pos.queue.pending')} ${queue.pending}` : ''}
      {queue.stuck.length > 0 ? ` · ${t('pos.queue.stuck')} ${queue.stuck.length}` : ''}
    </p>
  )
}
