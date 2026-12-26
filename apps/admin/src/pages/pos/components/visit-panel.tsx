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
import { useLocale, useT } from '../../../shared/i18n'
import { newKey } from '../../../shared/ids/new-key'
import { isNetworkFailure } from '../offline-queue'
import { usePosConfig } from '../hooks'
import { useRedeemVisitGift, useVisitGuest, useVisitMark, useVoidVisitMark } from '../visit-hooks'
import { useWide } from '../use-wide'
import { GuestTags } from './guest-tags'
import { Problem } from './problem'

/**
 * Карточка посещений на кассе: отметить услугу, выдать подарок, отменить ошибку.
 * docs/02, раздел 3.13. Вид — макет maket-kassa.png, 27.12.2026.
 *
 * ДВА НАЖАТИЯ, а не одно: вариант услуги и большая кнопка со словами, что будет. Список
 * длинный, соседние кнопки близко — промах обошёлся бы гостю чужой отметкой.
 *
 * КЛЮЧ ПОВТОРА ЖИВЁТ ДО ОТВЕТА СЕРВЕРА — как у подарков (`gift-list.tsx`).
 *
 * БЕЗ СВЯЗИ НЕ ОТМЕЧАЕМ: подарок считает сервер, и мастер должен знать его сейчас.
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
  data: { card, services },
  head,
}: {
  membershipId: string
  data: PosVisitCard
  head?: ReactElement
}): ReactElement | null {
  const t = useT()
  const locale = useLocale()
  const wide = useWide()
  const visits = useVisitGuest(membershipId)
  const mark = useVisitMark(membershipId)
  const redeem = useRedeemVisitGift(membershipId)
  const undo = useVoidVisitMark(membershipId)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [done, setDone] = useState<string | null>(null)
  /** Начатое нажатие: что именно → ключ. Отказ сервера ключ стирает, обрыв связи — нет. */
  const keys = useRef(new Map<string, string>())

  const busy = mark.isPending || redeem.isPending || undo.isPending
  const error = mark.error ?? redeem.error ?? undo.error

  const start = (action: string): string => {
    const key = keys.current.get(action) ?? newKey()
    keys.current.set(action, key)
    setDone(null)
    mark.reset()
    redeem.reset()
    undo.reset()
    return key
  }
  const settled =
    (action: string) =>
    (_result: unknown, failure: Error | null): void => {
      if (failure === null) {
        // Ответ принёс всю карточку: что дошло раньше, на ней уже видно.
        keys.current.clear()
      } else if (!isNetworkFailure(failure)) {
        keys.current.delete(action)
      }
    }

  const submit = (picked: Choice): void => {
    const action = `${picked.service.id}:${picked.option.key}`
    mark.mutate(
      { serviceId: picked.service.id, optionKey: picked.option.key, key: start(action) },
      {
        onSuccess: ({ gift }) => {
          setChoice(null)
          setDone(
            gift === null
              ? fill(t('pos.visits.marked'), { name: wordsOf(picked, locale) })
              : fill(t('pos.visits.earned'), { name: visitItemWords(gift.item, locale) }),
          )
        },
        onSettled: settled(action),
      },
    )
  }

  const give = (gift: PosVisitGuest['gifts'][number]): void => {
    redeem.mutate(
      { id: gift.id, key: start(gift.id) },
      {
        onSuccess: ({ item }) => {
          setDone(fill(t('pos.visits.given'), { name: visitItemWords(item, locale) }))
        },
        onSettled: settled(gift.id),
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
      busy={busy}
      onVoid={(id) => {
        start(id)
        keys.current.delete(id)
        undo.mutate(id, {
          onSuccess: () => {
            setDone(t('pos.visits.voided'))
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
            {isNetworkFailure(error) ? t('pos.visits.offline') : error.message}
          </Problem>
        )}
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
        {card?.isActive !== true ? (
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
