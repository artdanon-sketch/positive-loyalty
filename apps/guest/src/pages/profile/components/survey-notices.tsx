import type { ReactElement } from 'react'
import { SURVEY_BUTTONS, SURVEY_WORDS } from '@positive/contracts'

import { useErrorText } from '../../../shared/errors/error-text'
import { useLocale } from '../../../shared/i18n/i18n-context'
import { useSaveSurveySettings, useSurveySettings } from '../../card/survey/hooks'

/** Гость попросил не присылать опросы — здесь можно передумать. Не просил — блока нет. */
export function SurveyNotices(): ReactElement | null {
  const locale = useLocale()
  const errorText = useErrorText()
  const settings = useSurveySettings()
  const save = useSaveSurveySettings()

  if (settings.data?.surveys !== false) {
    return null
  }

  return (
    <section className="install">
      <p className="install__hint">{SURVEY_WORDS[locale].muted}</p>
      <button
        className="install__button"
        disabled={save.isPending}
        type="button"
        onClick={() => {
          save.mutate(true)
        }}
      >
        {SURVEY_BUTTONS[locale].unmute}
      </button>
      {save.isError ? (
        <p className="install__hint install__hint--error" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}
    </section>
  )
}
