import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'

import { useT } from '../../../shared/i18n'
import { useDirectorySettings, useSaveDirectorySettings } from '../hooks'

/**
 * «Показывать заведение в приложении гостя». docs/02, разделы 2.4 и 5.6.9.
 *
 * Выключено по умолчанию: список общий на всю сеть, и заведение попадает в него
 * только по решению владельца. Своя кнопка сохранения, как у соседних блоков.
 */
export function DirectorySettingsSection({ points }: { points: boolean }): ReactElement {
  const t = useT()
  const settings = useDirectorySettings()

  return (
    <section className="panel" aria-labelledby="directory-title">
      <h2 className="panel__title" id="directory-title">
        {t('directory.title')}
      </h2>
      <p className="field__hint">{t(points ? 'directory.hint' : 'directory.hint.visits')}</p>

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
        <DirectoryForm initial={settings.data.listed} />
      )}
    </section>
  )
}

function DirectoryForm({ initial }: { initial: boolean }): ReactElement {
  const t = useT()
  const save = useSaveDirectorySettings()
  const [listed, setListed] = useState(initial)

  const dirty = listed !== (save.data?.listed ?? initial)

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (dirty && !save.isPending) {
      save.mutate({ listed })
    }
  }

  return (
    <form onSubmit={submit}>
      <label className="toggle">
        <input
          type="checkbox"
          checked={listed}
          onChange={(event) => {
            setListed(event.target.checked)
          }}
        />
        <span className="toggle__text">
          <b>{t('directory.listed')}</b>
        </span>
      </label>

      <div className="save-bar">
        {save.isError ? (
          <p className="state__hint state__hint--error" role="alert">
            {save.error.message}
          </p>
        ) : save.isSuccess && !dirty ? (
          <p className="save-bar__ok" role="status">
            {t(listed ? 'directory.savedOn' : 'directory.savedOff')}
          </p>
        ) : null}
        <button
          className="button button--primary"
          type="submit"
          disabled={!dirty || save.isPending}
        >
          {save.isPending ? t('common.saving') : t('directory.save')}
        </button>
      </div>
    </form>
  )
}
