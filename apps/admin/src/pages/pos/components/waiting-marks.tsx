import { visitItemWords } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { useAuth } from '../../../shared/auth/auth-context'
import { fill } from '../../../shared/format/fill'
import { formatWhen } from '../../../shared/format/format'
import { useLocale, useT } from '../../../shared/i18n'
import { useSendWaiting, useVisitQueue } from '../visit-hooks'
import { dismissArrived, dropMark } from '../visit-queue'
import type { ArrivedMark, WaitingMark } from '../visit-queue'
import { Problem } from './problem'

/** Отметка без ответа сервера: сохранена, уйдёт сама, второй раз ставить не надо. */
export function WaitingMarkNote({ mark }: { mark: WaitingMark }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const send = useSendWaiting()
  const own = useAuth().session?.subject.staffId === mark.staffId
  const [sending, setSending] = useState(false)

  return (
    <Problem title={t('pos.visits.waiting')}>
      <b>{wordsOf(mark, locale)}</b>
      <br />
      {t('pos.visits.waitingHint')}
      {own ? null : (
        <>
          <br />
          {fill(t('pos.visits.waitingOther'), { staff: mark.staffName })}
        </>
      )}
      <button
        className="till-action till-action--plain till-action--center"
        type="button"
        disabled={sending}
        onClick={() => {
          setSending(true)
          void send(mark).finally(() => {
            setSending(false)
          })
        }}
      >
        {t(sending ? 'common.saving' : 'pos.visits.waitingSend')}
      </button>
    </Problem>
  )
}

/** Без гостя — все отметки этого планшета, на экране поиска. */
export function MarkNews({ membershipId }: { membershipId?: string }): ReactElement | null {
  const tenantId = useAuth().session?.subject.tenantId
  const { waiting, arrived } = useVisitQueue()
  const mine = (mark: WaitingMark): boolean =>
    mark.tenantId === tenantId && (membershipId === undefined || mark.membershipId === membershipId)
  const news = arrived.filter(({ mark }) => mine(mark))
  const refused = waiting.filter((mark) => mine(mark) && mark.refused !== undefined)
  // У открытого гостя ждущая отметка стоит на месте услуг (`VisitPanel`).
  const pending =
    membershipId === undefined
      ? waiting.filter((mark) => mine(mark) && mark.refused === undefined && mark.unanswered)
      : []

  if (news.length + refused.length + pending.length === 0) {
    return null
  }

  return (
    <div className="visit-queue">
      {news.map((item) => (
        <Arrived key={item.mark.key} item={item} />
      ))}
      {refused.map((mark) => (
        <Refused key={mark.key} mark={mark} />
      ))}
      {pending.map((mark) => (
        <WaitingMarkNote key={mark.key} mark={mark} />
      ))}
    </div>
  )
}

const wordsOf = ({ guestName, item, at }: WaitingMark, locale: string): string =>
  [
    ...(guestName === null ? [] : [guestName]),
    visitItemWords(item, locale),
    formatWhen(new Date(at).toISOString()),
  ].join(' · ')

function Arrived({ item: { mark, gift } }: { item: ArrivedMark }): ReactElement {
  const t = useT()
  const locale = useLocale()

  return (
    <div className="gifts__done visit-queue__done" role="status">
      <span>
        {fill(t('pos.visits.arrived'), { name: wordsOf(mark, locale) })}
        {gift === null
          ? null
          : ` ${fill(t('pos.visits.earned'), { name: visitItemWords(gift.item, locale) })}`}
      </span>
      <button
        className="link-button"
        type="button"
        onClick={() => {
          dismissArrived(mark.key)
        }}
      >
        {t('pos.visits.gotIt')}
      </button>
    </div>
  )
}

function Refused({ mark }: { mark: WaitingMark }): ReactElement {
  const t = useT()
  const locale = useLocale()

  return (
    <Problem title={t('pos.visits.refused')}>
      <b>{wordsOf(mark, locale)}</b>
      <br />
      {mark.refused}
      <button
        className="till-action till-action--plain till-action--center"
        type="button"
        onClick={() => {
          dropMark(mark.key)
        }}
      >
        {t('pos.visits.gotIt')}
      </button>
    </Problem>
  )
}
