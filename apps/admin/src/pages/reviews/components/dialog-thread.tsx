import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { Link } from 'react-router-dom'
import { DIALOG_TEXT_MAX } from '@positive/contracts'
import type { AdminDialogMessage, DialogReach } from '@positive/contracts'

import { ApiError } from '../../../shared/api/http'
import { formatDateTime } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { deliveryLabel, KIND_LABELS, reachLabel } from '../dialog-labels'
import { useDialogThread, useReadDialog, useSendDialogMessage } from '../dialogs-hooks'

/**
 * Переписка с одним гостем. docs/03, раздел 8.
 *
 * КУДА УЙДЁТ — ПОД ПОЛЕМ И ДО ОТПРАВКИ; написать нельзя — вместо поля сказано почему.
 * У каждого сообщения заведения — кто написал и что с ним стало.
 */

export function DialogThread({
  guestId,
  onBack,
}: {
  guestId: string
  onBack: () => void
}): ReactElement {
  const t = useT()
  const thread = useDialogThread(guestId)
  const { mutate: markRead } = useReadDialog(guestId)
  const listRef = useRef<HTMLOListElement>(null)

  const latest = thread.data?.pages[0]
  const messages = [...(thread.data?.pages ?? [])].reverse().flatMap((page) => page.messages)
  const lastId = latest?.messages.at(-1)?.id
  const lastGuestId = latest?.messages.filter((message) => message.author === 'GUEST').at(-1)?.id

  useEffect(() => {
    if (lastGuestId !== undefined) {
      markRead(lastGuestId)
    }
  }, [lastGuestId, markRead])

  // Новое сообщение видно сразу; подгрузка старых место чтения не сбивает — lastId прежний.
  useLayoutEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight })
  }, [lastId])

  return (
    <div className="panel dialogs__thread">
      <button className="link-button dialogs__back" type="button" onClick={onBack}>
        ← {t('dialogs.back')}
      </button>

      {latest === undefined ? (
        thread.isError ? (
          <div role="alert">
            <p className="state__hint state__hint--error">{thread.error.message}</p>
            <button className="button" type="button" onClick={() => void thread.refetch()}>
              {t('common.retry')}
            </button>
          </div>
        ) : (
          <p className="state__hint" role="status">
            {t('common.loading')}
          </p>
        )
      ) : (
        <>
          <header className="dialogs__head">
            <h2 className="panel__title">{latest.guest.displayName ?? t('guests.noName')}</h2>
            {latest.guest.phone === null ? null : (
              <span className="data-table__mono">{latest.guest.phone}</span>
            )}
            {latest.guest.membershipId === null ? null : (
              <Link className="link-button" to={`/guests?guest=${guestId}`}>
                {t('dialogs.openCard')}
              </Link>
            )}
          </header>

          <ol className="chat dialogs__messages" ref={listRef} aria-label={t('dialogs.messages')}>
            {thread.hasNextPage ? (
              <li className="chat__event">
                <button
                  className="link-button"
                  type="button"
                  disabled={thread.isFetchingNextPage}
                  onClick={() => void thread.fetchNextPage()}
                >
                  {t('dialogs.earlier')}
                </button>
              </li>
            ) : null}
            {messages.length === 0 ? (
              <li className="chat__event">{t('dialogs.noMessages')}</li>
            ) : (
              messages.map((message) => <Bubble key={message.id} message={message} />)
            )}
          </ol>

          <Composer guestId={guestId} reach={latest.reach} />
        </>
      )}
    </div>
  )
}

function Bubble({ message }: { message: AdminDialogMessage }): ReactElement {
  const t = useT()
  const ours = message.author === 'TEAM'
  const delivery = deliveryLabel(message)

  return (
    <li className={ours ? 'chat__message chat__message--ours' : 'chat__message'}>
      <span className="chat__meta">
        {ours ? (message.staffName ?? t('dialogs.venue')) : t('dialogs.guest')} ·{' '}
        <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)}</time>
        {message.kind === null ? null : (
          <span className={message.kind === 'COMPLAINT' ? 'chip chip--bad' : 'chip chip--neutral'}>
            {t(KIND_LABELS[message.kind])}
          </span>
        )}
      </span>
      <p className="chat__text">{message.text}</p>
      {delivery === null ? null : (
        <span className={delivery.bad ? 'chat__delivery chat__delivery--bad' : 'chat__delivery'}>
          {t(delivery.key)}
        </span>
      )}
    </li>
  )
}

function Composer({ guestId, reach }: { guestId: string; reach: DialogReach }): ReactElement {
  const t = useT()
  const send = useSendDialogMessage(guestId)
  const [text, setText] = useState('')
  // Ключ живёт столько же, сколько текст: повтор после обрыва связи — то же сообщение.
  const [key, setKey] = useState(() => crypto.randomUUID())

  const trimmed = text.trim()
  const ready = trimmed !== '' && !send.isPending

  const write = (value: string): void => {
    setText(value)
    setKey(crypto.randomUUID())
  }

  const submit = (event?: FormEvent): void => {
    event?.preventDefault()
    if (ready) {
      send.mutate(
        { key, text: trimmed },
        {
          onSuccess: () => {
            write('')
          },
        },
      )
    }
  }

  if (reach.refusal !== null) {
    return (
      <p className="dialogs__refusal" role="note">
        {t(reachLabel(reach))}
      </p>
    )
  }

  return (
    <form className="chat__form" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="dialog-text">
        {t('dialogs.input')}
      </label>
      <textarea
        id="dialog-text"
        className="field__input dialogs__input"
        rows={2}
        maxLength={DIALOG_TEXT_MAX}
        placeholder={t('dialogs.input')}
        value={text}
        disabled={send.isPending}
        onChange={(event) => {
          write(event.target.value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            submit()
          }
        }}
      />
      {send.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {send.error instanceof ApiError && send.error.code === 'DIALOG_UNANSWERED_LIMIT'
            ? t('dialogs.limit')
            : send.error.message}
        </p>
      ) : null}
      <div className="dialogs__send">
        <span className="field__hint">
          {t(reachLabel(reach))}
          {text.length > DIALOG_TEXT_MAX - 200
            ? ` · ${String(text.length)}/${String(DIALOG_TEXT_MAX)}`
            : ''}
        </span>
        <button className="button button--primary" type="submit" disabled={!ready}>
          {t(send.isPending ? 'dialogs.sending' : 'dialogs.send')}
        </button>
      </div>
    </form>
  )
}
