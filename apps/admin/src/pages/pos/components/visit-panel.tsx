import type {
  PosGuest,
  PosVisitCard,
  PosVisitGuest,
  VisitOption,
  VisitService,
} from '@positive/contracts'
import { visitItemWords, visitOptionWords, visitText } from '@positive/contracts'
import { useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatBaht, formatShortDate, formatWhen } from '../../../shared/format/format'
import { useAuth } from '../../../shared/auth/auth-context'
import { useLocale, useT } from '../../../shared/i18n'
import { newKey } from '../../../shared/ids/new-key'
import { isNetworkFailure } from '../offline-queue'
import { dismissArrivedOf, isUnsettled, waitingFor } from '../visit-queue'
import { usePosConfig } from '../hooks'
import {
  useRedeemVisitGift,
  useVisitGuest,
  useVisitMark,
  useVisitQueue,
  useVoidVisitMark,
} from '../visit-hooks'
import { useWide } from '../use-wide'
import { GuestTags } from './guest-tags'
import { Problem } from './problem'
import { MarkNews, WaitingMarkNote } from './waiting-marks'

/**
 * Карточка посещений на кассе: отметить услугу, выдать подарок, отменить ошибку.
 * docs/02, раздел 3.13. Вид — макет maket-kassa.png, 27.12.2026.
 *
 * ДВА НАЖАТИЯ, а не одно: вариант услуги и большая кнопка со словами, что будет. Список
 * длинный, соседние кнопки близко — промах обошёлся бы гостю чужой отметкой.
 *
 * НЕТ ОТВЕТА — ОТМЕТКА ЖДЁТ НА ПЛАНШЕТЕ и уйдёт сама с тем же ключом (`visit-queue.ts`). Пока
 * она ждёт, новых этому гостю не ставим: на месте услуг стоит она. Подарок без связи не
 * выдаём — мастер должен знать сейчас, отдавать или нет; ключ выдачи живёт до ответа.
 */

interface Choice {
  readonly service: VisitService
  readonly option: VisitOption
}

const wordsOf = ({ service, option }: Choice, locale: string): string =>
  visitItemWords({ name: service.name, minutes: option.minutes, label: option.label }, locale)

/** Экран заведения без баллов: вместо суммы чека — услуги. */
export function VisitStep({
  guest,
  data,
  onBack,
}: {
  guest: PosGuest
  data: PosVisitCard
  onBack: () => void
}): ReactElement {
  const t = useT()
  const tags = usePosConfig().data?.tags ?? []

  return (
    <div className="till-grid">
      <VisitPanel
        membershipId={guest.membershipId}
        guestName={guest.displayName}
        data={data}
        head={
          <>
            <button className="till-back" type="button" onClick={onBack}>
              ← {t('pos.sale.other')}
            </button>
            <div className="till-card till-card--plain visit-who">
              <b className="till-card__name">{guest.displayName ?? t('pos.guest.noName')}</b>
              <GuestTags available={tags} guest={guest} />
            </div>
          </>
        }
      />
    </div>
  )
}

export function VisitPanel({
  membershipId,
  guestName,
  data: { card, services, notCounted = [] },
  head,
}: {
  membershipId: string
  guestName: string | null
  data: PosVisitCard
  head?: ReactElement
}): ReactElement | null {
  const t = useT()
  const locale = useLocale()
  const wide = useWide()
  const visits = useVisitGuest(membershipId)
  const mark = useVisitMark(membershipId, guestName)
  const redeem = useRedeemVisitGift(membershipId)
  const undo = useVoidVisitMark(membershipId)
  const queue = useVisitQueue()
  const session = useAuth().session
  const waiting = waitingFor(queue, session?.subject.tenantId ?? '', membershipId)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [done, setDone] = useState<string | null>(null)
  /** Начатая выдача: подарок → ключ. Отказ сервера ключ стирает, обрыв связи — нет. */
  const keys = useRef(new Map<string, string>())

  const busy = mark.isPending || redeem.isPending || undo.isPending
  // Об отметке без ответа говорит `WaitingMarkNote`: она не «не получилось», а ждёт.
  const error = (isUnsettled(mark.error) ? null : mark.error) ?? redeem.error ?? undo.error

  const start = (): void => {
    setDone(null)
    // Прошлая весть рядом с новым нажатием читалась бы как ответ на него.
    dismissArrivedOf(membershipId)
    mark.reset()
    redeem.reset()
    undo.reset()
  }

  const submit = (picked: Choice): void => {
    const { service, option } = picked
    start()
    mark.mutate(
      {
        serviceId: service.id,
        optionKey: option.key,
        item: { name: service.name, minutes: option.minutes, label: option.label },
      },
      {
        // Дослаться могла прошлая отметка: называем ту, что дошла, а не ту, что нажали.
        onSuccess: ({ gift, mark: { item } }) => {
          setChoice(null)
          setDone(
            gift === null
              ? fill(t('pos.visits.marked'), { name: visitItemWords(item, locale) })
              : fill(t('pos.visits.earned'), { name: visitItemWords(gift.item, locale) }),
          )
        },
        // Отметка осталась ждать и дойдёт сама. Останься услуга выбранной, большая кнопка
        // вернулась бы нажатой наготове — лишнее касание, лишний штамп.
        onError: (failure) => {
          if (isUnsettled(failure)) {
            setChoice(null)
          }
        },
      },
    )
  }

  const give = (gift: PosVisitGuest['gifts'][number]): void => {
    const key = keys.current.get(gift.id) ?? newKey()
    keys.current.set(gift.id, key)
    start()
    redeem.mutate(
      { id: gift.id, key },
      {
        onSuccess: ({ item }) => {
          setDone(fill(t('pos.visits.given'), { name: visitItemWords(item, locale) }))
        },
        onSettled: (_result, failure) => {
          if (failure === null || !isUnsettled(failure)) {
            keys.current.delete(gift.id)
          }
        },
      },
    )
  }

  if (visits.data === undefined) {
    return (
      <div className="till-grid__side">
        {head}
        {visits.isError ? (
          <Problem title={t('pos.visits.unread')}>
            {isNetworkFailure(visits.error) ? t('login.error.network') : visits.error.message}
            <button
              className="till-action till-action--plain till-action--center"
              type="button"
              onClick={() => void visits.refetch()}
            >
              {t('common.retry')}
            </button>
          </Problem>
        ) : (
          <p role="status">{t('common.loading')}</p>
        )}
      </div>
    )
  }

  const guest = visits.data
  const marks = (
    <LastMarks
      marks={guest.marks}
      // Ждущая может уже стоять в этом списке: отменишь её — а досылка скажет «поставлена».
      busy={busy || waiting !== undefined}
      onVoid={(id) => {
        const before = guest.gifts.length
        start()
        undo.mutate(id, {
          onSuccess: ({ gifts }) => {
            setDone(t(gifts.length < before ? 'pos.visits.voidedGift' : 'pos.visits.voided'))
          },
        })
      }}
    />
  )

  return (
    <>
      <div className="till-grid__side">
        {head}
        <Progress guest={guest} />
        <div className="visit-news" aria-live="polite">
          {done === null ? null : <p className="gifts__done">{done}</p>}
        </div>
        {error === null ? null : (
          <Problem title={t('pos.visits.failed')}>
            {isUnsettled(error) ? t('pos.visits.offline') : error.message}
          </Problem>
        )}
        <MarkNews membershipId={membershipId} />
        {guest.gifts.map((gift) => (
          <ReadyGift
            key={gift.id}
            name={visitItemWords(gift.item, locale)}
            since={formatShortDate(gift.issuedAt)}
            busy={busy}
            onGive={() => {
              give(gift)
            }}
          />
        ))}
        {wide ? marks : null}
      </div>

      <div className="till-grid__main">
        {/* Отправлена не отсюда и ещё в пути — тоже она: новое нажатие слилось бы с ней. */}
        {waiting !== undefined && !mark.isPending ? (
          <WaitingMarkNote mark={waiting} />
        ) : card?.isActive !== true ? (
          <Problem tone="calm">{t('pos.visits.off')}</Problem>
        ) : services.length === 0 ? (
          <Problem tone="calm">{t('pos.visits.noServices')}</Problem>
        ) : (
          <>
            <Services
              services={services}
              choice={choice}
              onChoose={(picked) => {
                setChoice(picked)
                setDone(null)
              }}
            />
            <button
              className="till-action till-action--earn till-action--center visit-go"
              type="button"
              disabled={choice === null || busy}
              onClick={() => {
                if (choice !== null) {
                  submit(choice)
                }
              }}
            >
              {choice === null ? (
                t('pos.visits.choose')
              ) : mark.isPending ? (
                t('common.saving')
              ) : (
                <span>
                  {fill(t('pos.visits.mark'), { name: wordsOf(choice, locale) })}
                  <small>
                    {fill(t('pos.visits.becomes'), {
                      done: guest.done + 1,
                      needed: guest.needed,
                    })}
                  </small>
                </span>
              )}
            </button>
            {notCounted.length === 0 ? null : (
              <p className="visit-note">
                {fill(t('pos.visits.notCounted'), {
                  names: notCounted.map((name) => visitText(name, locale)).join(', '),
                })}
              </p>
            )}
          </>
        )}
      </div>
      {/* На телефоне — под услугами: отмечают чаще, чем отменяют. */}
      {wide ? null : marks}
    </>
  )
}

function Progress({ guest }: { guest: PosVisitGuest }): ReactElement {
  const t = useT()
  const locale = useLocale()

  return (
    <section className="till-card" aria-labelledby="visit-progress">
      <h2 className="visit-title" id="visit-progress">
        <b>{fill(t('pos.visits.count'), { done: guest.done, needed: guest.needed })}</b>
        {' · '}
        {fill(t('pos.visits.left'), { left: Math.max(0, guest.needed - guest.done) })}
      </h2>
      <div className="visit-dots" aria-hidden="true">
        {Array.from({ length: guest.needed }, (_, index) => (
          <i key={index} data-on={index < guest.done || undefined}>
            {index < guest.done ? '✓' : index + 1}
          </i>
        ))}
      </div>
      {guest.leader === null ? null : (
        <p className="till-card__meta">
          {fill(t('pos.visits.leader'), { name: visitItemWords(guest.leader, locale) })}
        </p>
      )}
    </section>
  )
}

/** Отмены у выдачи нет — поэтому «Выдать» переспрашивает. */
function ReadyGift({
  name,
  since,
  busy,
  onGive,
}: {
  name: string
  since: string
  busy: boolean
  onGive: () => void
}): ReactElement {
  const t = useT()
  const [asking, setAsking] = useState(false)

  return (
    <div className="till-gift visit-gift">
      <span className="till-gift__text">
        <b>🎁 {t(asking ? 'pos.visits.giveSure' : 'pos.visits.ready')}</b>
        {name}
        <small>{fill(t('pos.visits.since'), { date: since })}</small>
      </span>
      {asking ? (
        <span className="visit-gift__ask">
          <button className="till-gift__give" type="button" disabled={busy} onClick={onGive}>
            {t('pos.visits.giveYes')}
          </button>
          <button
            className="link-button"
            type="button"
            disabled={busy}
            onClick={() => {
              setAsking(false)
            }}
          >
            {t('common.cancel')}
          </button>
        </span>
      ) : (
        <button
          className="till-gift__give"
          type="button"
          disabled={busy}
          onClick={() => {
            setAsking(true)
          }}
        >
          {t('pos.rewards.give')}
        </button>
      )}
    </div>
  )
}

function LastMarks({
  marks,
  busy,
  onVoid,
}: {
  marks: PosVisitGuest['marks']
  busy: boolean
  onVoid: (id: string) => void
}): ReactElement | null {
  const t = useT()
  const locale = useLocale()

  if (marks.length === 0) {
    return null
  }

  return (
    <section className="recent visit-marks" aria-labelledby="visit-marks">
      <h2 className="till-label" id="visit-marks">
        {t('pos.visits.last')}
      </h2>
      <ul>
        {marks.map((row) => (
          <li key={row.id}>
            <span className="recent__guest">{visitItemWords(row.item, locale)}</span>
            <span className="recent__time">{formatWhen(row.at)}</span>
            {row.canVoid ? (
              <button
                className="recent__void"
                type="button"
                disabled={busy}
                onClick={() => {
                  onVoid(row.id)
                }}
              >
                {t('pos.done.void')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="visit-note">{t('pos.visits.voidRule')}</p>
    </section>
  )
}

function Services({
  services,
  choice,
  onChoose,
}: {
  services: readonly VisitService[]
  choice: Choice | null
  onChoose: (choice: Choice) => void
}): ReactElement {
  const t = useT()
  const locale = useLocale()
  const sections = [...new Set(services.map(({ section }) => visitText(section, locale)))]
  const [open, setOpen] = useState<string | null>(null)
  const current = open !== null && sections.includes(open) ? open : sections[0]

  return (
    <>
      {sections.length < 2 ? null : (
        <div className="visit-sections" role="group" aria-label={t('pos.visits.sections')}>
          {sections.map((section) => (
            <button
              key={section}
              type="button"
              aria-pressed={section === current}
              onClick={() => {
                setOpen(section)
              }}
            >
              {section}
            </button>
          ))}
        </div>
      )}
      <ul className="visit-services">
        {services
          .filter(({ section }) => visitText(section, locale) === current)
          .map((service) => (
            <li key={service.id}>
              <b>{visitText(service.name, locale)}</b>
              <span className="visit-services__options">
                {service.options.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-label={wordsOf({ service, option }, locale)}
                    aria-pressed={
                      choice?.service.id === service.id && choice.option.key === option.key
                    }
                    onClick={() => {
                      onChoose({ service, option })
                    }}
                  >
                    {visitOptionWords(option, locale) || t('pos.visits.pick')}
                    <small>{formatBaht(option.price)}</small>
                  </button>
                ))}
              </span>
            </li>
          ))}
      </ul>
    </>
  )
}
