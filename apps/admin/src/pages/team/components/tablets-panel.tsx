import type { CreateTabletResult } from '@positive/contracts'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { APPS_URL } from '../../../shared/config/env'
import { isNativeApp } from '../../../shared/config/platform'
import { formatDateTime } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { usePointsOn } from '../../visit-card/hooks'
import { useInviteTablet, useRevokeTablet, useTablets } from '../hooks'

/**
 * «Программа кассира»: открыть самому или подключить планшет. docs/02, раздел 1.4.4.
 *
 * Владелец 16.12.2026: «дай мне доступ к этой программе так как я не знаю логин
 * и пароль». Поэтому первая кнопка открывает её прямо здесь, под владельцем, а
 * планшету достаточно QR — ни кода устройства, ни пароля на нём не набирают.
 */
export function TabletsPanel(): ReactElement {
  const t = useT()
  const points = usePointsOn()
  const tablets = useTablets()
  const invite = useInviteTablet()
  const revoke = useRevokeTablet()

  const [label, setLabel] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)

  const issued = invite.data
  const connected =
    issued !== undefined && tablets.data?.some((item) => item.id === issued.id) === true
  const waiting = issued !== undefined && !connected
  const { refetch } = tablets
  const { reset } = invite
  const expiresAt = issued?.expiresAt

  // Пока QR на экране, ждём планшет: подключился — строка появляется сама. Истёкший
  // QR убираем: навести на него камеру значило бы получить отказ.
  useEffect(() => {
    if (!waiting || expiresAt === undefined) {
      return
    }
    const timer = window.setInterval(() => {
      if (Date.parse(expiresAt) <= Date.now()) {
        reset()
      } else {
        void refetch()
      }
    }, 3_000)
    return () => {
      window.clearInterval(timer)
    }
  }, [expiresAt, refetch, reset, waiting])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    invite.mutate(
      { label: label.trim() },
      {
        onSuccess: () => {
          setFormOpen(false)
          setLabel('')
        },
      },
    )
  }

  const error = invite.error ?? revoke.error ?? tablets.error

  return (
    <section className="panel tablets" aria-labelledby="tablets-title">
      <h2 className="panel__title" id="tablets-title">
        {t('tablets.title')}
      </h2>
      <p className="state__hint">{t(points ? 'tablets.lead' : 'tablets.lead.visits')}</p>

      <div className="tablets__row">
        <Link className="button button--primary" to="/pos">
          {t('tablets.openHere')}
        </Link>
        {formOpen ? null : (
          <button
            className="button"
            type="button"
            onClick={() => {
              reset()
              setFormOpen(true)
            }}
          >
            {t('tablets.connect')}
          </button>
        )}
      </div>

      {formOpen ? (
        <form className="tablets__row" onSubmit={submit}>
          <label className="field">
            <span className="field__label">{t('tablets.name')}</span>
            <input
              className="field__input"
              maxLength={60}
              placeholder={t('tablets.namePlaceholder')}
              value={label}
              onChange={(event) => {
                setLabel(event.target.value)
              }}
            />
          </label>
          <button
            className="button button--primary"
            type="submit"
            disabled={invite.isPending || label.trim() === ''}
          >
            {t('tablets.showQr')}
          </button>
        </form>
      ) : null}

      {waiting ? <TabletInvite issued={issued} /> : null}

      {connected ? (
        <p className="row-actions__ok" role="status">
          {t('tablets.connected')}
        </p>
      ) : null}

      {tablets.data === undefined || tablets.data.length === 0 ? null : (
        <ul className="tablets__list" aria-label={t('tablets.list')}>
          {tablets.data.map((item) => (
            <li key={item.id}>
              <b>{item.label}</b>
              <span className="data-table__sub">
                {confirming === item.id
                  ? t('tablets.offConfirm')
                  : formatDateTime(item.lastSeenAt ?? item.pairedAt)}
              </span>
              <button
                className={confirming === item.id ? 'button button--danger' : 'button'}
                type="button"
                disabled={revoke.isPending}
                onClick={() => {
                  if (confirming === item.id) {
                    revoke.mutate(item.id)
                    setConfirming(null)
                  } else {
                    setConfirming(item.id)
                  }
                }}
              >
                {t('tablets.off')}
              </button>
              {confirming === item.id ? (
                <button
                  className="button button--ghost"
                  type="button"
                  onClick={() => {
                    setConfirming(null)
                  }}
                >
                  {t('team.form.cancel')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {error !== null ? (
        <p className="state__hint state__hint--error" role="alert">
          {error.message}
        </p>
      ) : null}
    </section>
  )
}

/** QR и код одного подключения. */
function TabletInvite({ issued }: { issued: CreateTabletResult }): ReactElement {
  const t = useT()
  const [copied, setCopied] = useState(false)

  // В приложении адрес страницы — сам телефон: такая ссылка на планшете не откроется.
  const url = isNativeApp() ? null : `${window.location.origin}/tablet#code=${issued.code}`

  return (
    <div className="tablets__row tablets__invite" role="status">
      {url === null ? null : (
        <div className="pos-invite__qr">
          <QRCodeSVG
            value={url}
            size={180}
            level="M"
            bgColor="transparent"
            fgColor="currentColor"
            marginSize={2}
            role="img"
            aria-label={t('tablets.qr')}
          />
        </div>
      )}
      <div>
        {url === null ? null : <p>{t('tablets.scanHint')}</p>}
        <p>
          {t('tablets.codeHint')}{' '}
          <b className="tablets__code">
            {issued.code.slice(0, 4)} {issued.code.slice(4)}
          </b>
        </p>
        <p className="state__hint">{t('tablets.expires')}</p>
        <p className="state__hint">
          {t('tablets.noApp')}{' '}
          {/* Адрес набирают руками: перенос по дефису читался бы как часть адреса. */}
          <a
            href={`${APPS_URL}/#cashier`}
            target="_blank"
            rel="noreferrer"
            style={{ whiteSpace: 'nowrap' }}
          >
            {APPS_URL.replace('https://', '')}
          </a>
        </p>
        {url === null ? null : (
          <button
            className="button"
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(url).then(
                () => {
                  setCopied(true)
                },
                () => undefined,
              )
            }}
          >
            {copied ? t('tablets.copied') : t('tablets.copy')}
          </button>
        )}
      </div>
    </div>
  )
}
