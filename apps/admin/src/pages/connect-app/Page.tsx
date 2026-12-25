import type { OwnerCodeCreated, OwnerCodeState } from '@positive/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAuth } from '../../shared/auth/auth-context'
import { APPS_URL } from '../../shared/config/env'
import { fill } from '../../shared/format/fill'
import { useT } from '../../shared/i18n'
import { useNetworkAccess } from '../../shared/network/use-network'
import { spaced } from '../connect/spaced'
import { BackButton } from '../guests/components/back-button'
import { QueryState } from '../guests/components/query-state'
import { forgetCode, readCode, rememberCode } from './shown-code'

/**
 * «Подключить приложение» — `/connect-app` (26.12.2026). docs/02, раздел 1.4.5.
 *
 * Открывается из бэк-офиса, в который вошли через POSik: восемь цифр на две минуты,
 * а когда их введут — вопрос, чей это телефон. Право даёт вход через POSik и проверяет
 * сервер; вошедшему паролем страница объясняет, откуда её открывать.
 *
 * ТЕЛЕФОН ЧАСТО ОДИН: код смотрят в браузере, уходят с ним в приложение и возвращаются
 * подтвердить. За это время браузер мог выгрузить вкладку — код помнит `shown-code.ts`.
 */
export function ConnectAppPage(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const access = useNetworkAccess()

  return (
    <section className="page page--form">
      <BackButton
        label={t('nav.overview')}
        onBack={() => {
          void navigate('/')
        }}
      />
      <h1 className="page__title">{t('connectApp.title')}</h1>
      {access.data === undefined ? (
        <QueryState query={access} />
      ) : access.data.until === null ? (
        <p className="page__subtitle">{t('connectApp.fromPosik')}</p>
      ) : (
        <CodeDialog />
      )}
      <p className="field__hint">
        {t('connectApp.noApp')}{' '}
        <a href={`${APPS_URL}/#owner`} target="_blank" rel="noreferrer">
          {t('connectApp.download')}
        </a>
      </p>
    </section>
  )
}

function CodeDialog(): ReactElement {
  const t = useT()
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  // Код просят кнопкой, а не открытием страницы: лишний действующий код не нужен.
  const create = useMutation({
    mutationFn: () => authFetch<OwnerCodeCreated>('/auth/staff/owner-codes', { method: 'POST' }),
    onSuccess: (next) => {
      rememberCode(next)
      decide.reset()
    },
  })
  const [remembered] = useState(readCode)
  const shown = create.data ?? remembered
  const id = shown?.id
  const key = ['owner-code', id]

  const state = useQuery({
    queryKey: key,
    queryFn: () => authFetch<OwnerCodeState>(`/auth/staff/owner-codes/${id ?? ''}`),
    enabled: id !== undefined,
    // Вернулись из приложения — вопрос «ваш ли телефон» нужен сразу.
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) =>
      query.state.data?.status === 'DONE' || query.state.data?.status === 'CLOSED' ? false : 2_000,
  })

  const decide = useMutation({
    mutationFn: (allow: boolean) =>
      authFetch<OwnerCodeState>(`/auth/staff/owner-codes/${id ?? ''}/decision`, {
        method: 'POST',
        body: JSON.stringify({ allow }),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(key, next)
    },
  })

  const status = id === undefined ? 'CLOSED' : (state.data?.status ?? 'WAITING')
  const problem = create.error ?? decide.error
  const isOver = status === 'DONE' || status === 'CLOSED'

  useEffect(() => {
    if (isOver && id !== undefined) {
      forgetCode()
    }
  }, [isOver, id])

  return (
    <>
      {id === undefined ? <p className="page__subtitle">{t('connectApp.hint')}</p> : null}

      {status === 'WAITING' && shown !== undefined ? (
        <>
          <p className="page__subtitle">{t('connectApp.enter')}</p>
          <p className="connect__big">{spaced(shown.code)}</p>
          <p className="page__subtitle">{t('connectApp.comeBack')}</p>
          <p className="field__hint">{t('connect.hint')}</p>
        </>
      ) : null}

      {status === 'ENTERED' ? (
        <div className="connect__ask" role="alertdialog" aria-labelledby="whose-phone">
          <h2 className="overview__title" id="whose-phone">
            {fill(t('connectApp.whose'), {
              device: state.data?.device ?? t('connectApp.unknown'),
            })}
          </h2>
          <p className="page__subtitle">{t('connectApp.whoseHint')}</p>
          <div className="connect__choice">
            <button
              className="button button--primary"
              type="button"
              disabled={decide.isPending}
              onClick={() => {
                decide.mutate(true)
              }}
            >
              {t('connectApp.allow')}
            </button>
            <button
              className="button"
              type="button"
              disabled={decide.isPending}
              onClick={() => {
                decide.mutate(false)
              }}
            >
              {t('connectApp.refuse')}
            </button>
          </div>
        </div>
      ) : null}

      <p className="page__subtitle" role="status">
        {status === 'ALLOWED'
          ? t('connectApp.opening')
          : status === 'DONE'
            ? t('connectApp.done')
            : status === 'CLOSED' && id !== undefined
              ? t(decide.variables === false ? 'connectApp.refused' : 'connectApp.expired')
              : null}
      </p>

      {problem === null ? null : (
        <p className="login__error" role="alert">
          {problem.message}
        </p>
      )}

      {isOver ? (
        <button
          className={status === 'DONE' ? 'button' : 'button button--primary'}
          type="button"
          disabled={create.isPending}
          onClick={() => {
            create.mutate()
          }}
        >
          {t(id === undefined ? 'connectApp.show' : 'connectApp.another')}
        </button>
      ) : null}
    </>
  )
}
