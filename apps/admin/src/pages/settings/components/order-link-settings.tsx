import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { OrderUrl } from '@positive/contracts'

import { useT } from '../../../shared/i18n'
import { useOrderLinkSettings, useSaveOrderLinkSettings } from '../hooks'

/**
 * «Заказ из приложения гостя» — адрес сайта для кнопки «Заказать». docs/02, раздел 5.6.10.
 *
 * Владелец 15.12.2026: заказ — пока через сайт заведения, родное меню — потом. Пустое поле —
 * кнопки нет. Адрес проверяется здесь той же схемой, что на сервере (только https и имя
 * сайта), чтобы владелец увидел ошибку сразу, а не после «Сохранить».
 */
export function OrderLinkSettingsSection(): ReactElement {
  const t = useT()
  const settings = useOrderLinkSettings()

  return (
    <section className="panel" aria-labelledby="order-link-title">
      <h2 className="panel__title" id="order-link-title">
        {t('orderLink.title')}
      </h2>
      <p className="field__hint">{t('orderLink.hint')}</p>

      {settings.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : settings.isError ? (
        <div role="alert">
          <p className="state__hint state__hint--error">{settings.error.message}</p>
          <button
            className="button"
            type="button"
            onClick={() => {
              void settings.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <OrderLinkForm initial={settings.data.url} />
      )}
    </section>
  )
}

function OrderLinkForm({ initial }: { initial: string | null }): ReactElement {
  const t = useT()
  const save = useSaveOrderLinkSettings()
  const [draft, setDraft] = useState(initial ?? '')
  const [invalid, setInvalid] = useState(false)

  // После сохранения хук кладёт ответ в кэш — `initial` уже сохранённый адрес.
  const saved = initial
  const typed = draft.trim() === '' ? null : draft.trim()
  const dirty = typed !== saved

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (!dirty || save.isPending) {
      return
    }

    if (typed !== null && !OrderUrl.safeParse(typed).success) {
      setInvalid(true)
      return
    }

    save.mutate({ url: typed })
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="order-link-url">
          {t('orderLink.url')}
        </label>
        <input
          id="order-link-url"
          className="field__input"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://"
          aria-invalid={invalid}
          aria-describedby={invalid ? 'order-link-invalid' : undefined}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setInvalid(false)
          }}
        />
        {invalid ? (
          <p className="state__hint state__hint--error" id="order-link-invalid" role="alert">
            {t('orderLink.invalid')}
          </p>
        ) : null}
      </div>

      <div className="save-bar">
        {save.isError ? (
          <p className="state__hint state__hint--error" role="alert">
            {save.error.message}
          </p>
        ) : save.isSuccess && !dirty ? (
          <p className="save-bar__ok" role="status">
            {t(saved === null ? 'orderLink.savedOff' : 'orderLink.savedOn')}
          </p>
        ) : null}
        <button
          className="button button--primary"
          type="submit"
          disabled={!dirty || save.isPending}
        >
          {save.isPending ? t('common.saving') : t('orderLink.save')}
        </button>
      </div>
    </form>
  )
}
