import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { useParams } from 'react-router-dom'
import { DIALOG_TEXT_MAX } from '@positive/contracts'
import type { GuestDialogMessageView } from '@positive/contracts'

import { useErrorText } from '../../shared/errors/error-text'
import { Trouble } from '../../shared/errors/trouble'
import { formatDateTime } from '../../shared/format/baht'
import { useLocale, useT } from '../../shared/i18n/i18n-context'
import { useGoBack } from '../../shared/navigation/go-back'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useNativePushSession } from '../../shared/push/use-native-push'
import { useDialog, useReadMessages, useSendMessage, useStopDialog } from '../messages/hooks'
import { useVisibleBox } from '../order/use-visible-box'

/**
 * Переписка с заведением — `/messages/:tenantId`. docs/02, раздел 2.10.1.
 *
 * ВО ВЕСЬ ЭКРАН, БЕЗ НИЖНЕГО МЕНЮ: поле ввода стоит на клавиатуре, а меню под ним отняло бы
 * последние строки. Видимую высоту берём из `useVisibleBox` — там же, почему.
 *
 * ОСТАНОВИТЬ МОЖНО ЗДЕСЬ ЖЕ и вернуть одним нажатием, поэтому подтверждения не спрашиваем.
 */
export function Page(): ReactElement {
  const { tenantId = '' } = useParams()
  return <Dialog key={tenantId} tenantId={tenantId} />
}

function Dialog({ tenantId }: { tenantId: string }): ReactElement {
  const t = useT()
  const box = useVisibleBox()
  const goBack = useGoBack('/messages')
  const dialog = useDialog(tenantId)
  const { mutate: markRead } = useReadMessages(tenantId)
  const stop = useStopDialog(tenantId)
  const bodyRef = useRef<HTMLDivElement>(null)
  // Экран вне каркаса, а нажатие на уведомление должно работать и здесь.
  useNativePushSession()

  const latest = dialog.data?.pages[0]
  const messages = [...(dialog.data?.pages ?? [])].reverse().flatMap((page) => page.messages)
  const lastId = latest?.messages.at(-1)?.id
  const lastTeamId = latest?.messages.filter((message) => message.author === 'TEAM').at(-1)?.id

  useEffect(() => {
    if (lastTeamId !== undefined) {
      markRead(lastTeamId)
    }
  }, [lastTeamId, markRead])

  // Новое сообщение и открытая клавиатура — к последней строке; подгрузка старых — на месте.
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo?.({ top: bodyRef.current.scrollHeight })
  }, [lastId, box.height])

  return (
    <main className="dialog-screen" style={{ top: box.top, height: box.height }}>
      <ScreenHead title={latest?.venue ?? t('dialogs.title')} back onBack={goBack} />

      <div className="dialog-screen__body" ref={bodyRef}>
        {latest === undefined ? (
          dialog.isError ? (
            <Trouble error={dialog.error} onRetry={() => void dialog.refetch()} />
          ) : (
            <p className="dialog-screen__note" role="status">
              {t('card.restoring')}
            </p>
          )
        ) : (
          <ol className="bubbles" aria-label={t('dialogs.messages')}>
            {dialog.hasNextPage ? (
              <li className="bubbles__event">
                <button
                  className="review__link"
                  type="button"
                  disabled={dialog.isFetchingNextPage}
                  onClick={() => void dialog.fetchNextPage()}
                >
                  {t('dialogs.earlier')}
                </button>
              </li>
            ) : null}
            {messages.length === 0 ? (
              <li className="bubbles__event">{t('dialogs.empty')}</li>
            ) : (
              messages.map((message) => <Bubble key={message.id} message={message} />)
            )}
          </ol>
        )}
      </div>

      {latest === undefined ? null : (
        <footer className="dialog-screen__foot">
          {latest.stopped ? (
            <p className="dialog-screen__note" role="status">
              {t('dialogs.stopped')}{' '}
              <button
                className="review__link"
                type="button"
                disabled={stop.isPending}
                onClick={() => {
                  stop.mutate(false)
                }}
              >
                {t('dialogs.resume')}
              </button>
            </p>
          ) : null}
          <Composer tenantId={tenantId} />
          {latest.stopped || messages.length === 0 ? null : (
            <button
              className="dialog-screen__stop"
              type="button"
              disabled={stop.isPending}
              onClick={() => {
                stop.mutate(true)
              }}
            >
              {t('dialogs.stop')}
            </button>
          )}
        </footer>
      )}
    </main>
  )
}

const KIND_LABELS = {
  COMPLAINT: 'message.kind.COMPLAINT',
  SUGGESTION: 'message.kind.SUGGESTION',
} as const

function Bubble({ message }: { message: GuestDialogMessageView }): ReactElement {
  const t = useT()
  const locale = useLocale()

  return (
    <li className={message.author === 'GUEST' ? 'bubble bubble--mine' : 'bubble'}>
      {message.kind === null ? null : (
        <span className="bubble__kind">{t(KIND_LABELS[message.kind])}</span>
      )}
      <p className="bubble__text">{message.text}</p>
      <time className="bubble__time" dateTime={message.createdAt}>
        {formatDateTime(message.createdAt, locale)}
      </time>
    </li>
  )
}

function Composer({ tenantId }: { tenantId: string }): ReactElement {
  const t = useT()
  const errorText = useErrorText()
  const send = useSendMessage(tenantId)
  const [text, setText] = useState('')
  // Ключ живёт столько же, сколько текст: повтор после обрыва связи — то же сообщение.
  const [key, setKey] = useState(() => crypto.randomUUID())

  const trimmed = text.trim()
  const ready = trimmed !== '' && !send.isPending

  const write = (value: string): void => {
    setText(value)
    setKey(crypto.randomUUID())
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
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

  return (
    <form className="composer" onSubmit={submit}>
      {send.isError ? (
        <p className="review__hint review__hint--error" role="alert">
          {errorText(send.error)}
        </p>
      ) : null}
      <div className="composer__row">
        <textarea
          className="review__input composer__input"
          aria-label={t('dialogs.input')}
          placeholder={t('dialogs.input')}
          rows={2}
          maxLength={DIALOG_TEXT_MAX}
          value={text}
          readOnly={send.isPending}
          onChange={(event) => {
            write(event.target.value)
          }}
        />
        <button className="composer__send" type="submit" disabled={!ready}>
          {t('message.send')}
        </button>
      </div>
    </form>
  )
}
