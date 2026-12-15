import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { encodeTelegramStart } from '@positive/contracts'

import { useAuth } from '../../../shared/auth/auth-context'
import { GUEST_URL } from '../../../shared/config/env'
import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import {
  useChannels,
  useChannelTelegramBot,
  useCreateChannel,
  useUpdateChannel,
} from '../channel-hooks'

/**
 * Блок «Источники трафика» в настройках. docs/03, раздел 9 · docs/11, У7.
 *
 * У КАЖДОГО ИСТОЧНИКА — ГОТОВАЯ ССЫЛКА. Владелец не собирает её руками: копирует
 * одной кнопкой и печатает QR-кодом на табличке или ставит в профиль Instagram.
 * Код в ссылке выдаёт сервер.
 *
 * ВТОРАЯ ССЫЛКА — ДЛЯ TELEGRAM. Приложения гостя нет в магазинах, поэтому основной
 * вход — мини-приложение бота (решение владельца 15.12.2026). Ссылка
 * `t.me/<бот>?startapp=…` открывает карту прямо в Telegram с тем же заведением и
 * источником. Бот не настроен — второй строки нет, нерабочую ссылку не печатаем.
 *
 * ВЫКЛЮЧИТЬ, А НЕ УДАЛИТЬ. Выключенный источник остаётся в списке и в отчёте —
 * его прошлые гости никуда не делись, — но новых гостей по ссылке не принимает.
 */

const channelLink = (tenantId: string, code: string): string =>
  `${GUEST_URL}/?venue=${encodeURIComponent(tenantId)}&src=${encodeURIComponent(code)}`

const telegramLink = (bot: string, tenantId: string, code: string): string =>
  `https://t.me/${bot}?startapp=${encodeTelegramStart({ kind: 'channel', tenantId, code })}`

interface LinkRowProps {
  readonly id: string
  readonly label: string
  readonly value: string
}

function LinkRow({ id, label, value }: LinkRowProps): ReactElement {
  const t = useT()
  const [copied, setCopied] = useState(false)

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      // Браузер не дал доступ к буферу — ссылка остаётся в поле, её можно выделить.
      setCopied(false)
    }
  }

  return (
    <>
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <div className="channel-list__link">
        <input
          id={id}
          className="field__input"
          type="text"
          readOnly
          value={value}
          onFocus={(event) => {
            event.target.select()
          }}
        />
        <button
          className="button"
          type="button"
          onClick={() => {
            void copy()
          }}
        >
          {t('channelSettings.copy')}
        </button>
        {copied ? (
          <span className="row-actions__ok" role="status">
            {t('channelSettings.copied')}
          </span>
        ) : null}
      </div>
    </>
  )
}

export function ChannelSettingsSection(): ReactElement {
  const t = useT()
  const tenantId = useAuth().session?.subject.tenantId ?? ''
  const channels = useChannels()
  const create = useCreateChannel()
  const update = useUpdateChannel()
  const bot = useChannelTelegramBot().data?.botUsername ?? null

  const [name, setName] = useState('')

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (name.trim() === '' || create.isPending) {
      return
    }

    create.mutate(
      { name: name.trim() },
      {
        onSuccess: () => {
          setName('')
        },
      },
    )
  }

  return (
    <section className="panel" aria-labelledby="channel-settings-title">
      <h2 className="panel__title" id="channel-settings-title">
        {t('channelSettings.title')}
      </h2>
      <p className="field__hint">{t('channelSettings.hint')}</p>

      {channels.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : channels.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {channels.error.message}
        </p>
      ) : channels.data.length === 0 ? (
        <p className="state__hint">{t('channelSettings.empty')}</p>
      ) : (
        <ul className="channel-list">
          {channels.data.map((channel) => {
            return (
              <li
                key={channel.id}
                className={
                  channel.isActive
                    ? 'channel-list__item'
                    : 'channel-list__item channel-list__item--off'
                }
              >
                <div className="channel-list__head">
                  <b>{channel.name}</b>
                  {channel.isActive ? null : (
                    <span className="chip chip--muted">{t('channelSettings.off')}</span>
                  )}
                  <button
                    className="button"
                    type="button"
                    disabled={update.isPending}
                    onClick={() => {
                      update.mutate({ id: channel.id, input: { isActive: !channel.isActive } })
                    }}
                  >
                    {t(channel.isActive ? 'channelSettings.disable' : 'channelSettings.enable')}
                  </button>
                </div>
                <LinkRow
                  id={`channel-link-${channel.id}`}
                  label={fill(t('channelSettings.link'), { name: channel.name })}
                  value={channelLink(tenantId, channel.code)}
                />
                {bot === null ? null : (
                  <LinkRow
                    id={`channel-tg-${channel.id}`}
                    label={fill(t('channelSettings.telegramLink'), { name: channel.name })}
                    value={telegramLink(bot, tenantId, channel.code)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}

      <form className="form-row" onSubmit={submit}>
        <div className="field">
          <label className="field__label" htmlFor="channel-settings-name">
            {t('channelSettings.name')}
          </label>
          <input
            id="channel-settings-name"
            className="field__input"
            type="text"
            maxLength={60}
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
            }}
          />
        </div>
        <button
          className="button button--primary"
          type="submit"
          disabled={name.trim() === '' || create.isPending}
        >
          {t('channelSettings.create')}
        </button>
      </form>

      {create.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {create.error.message}
        </p>
      ) : null}
      {update.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {update.error.message}
        </p>
      ) : null}
    </section>
  )
}
