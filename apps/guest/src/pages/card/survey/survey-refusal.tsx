import type { ReactElement } from 'react'
import { SURVEY_BUTTONS, SURVEY_WORDS } from '@positive/contracts'
import type { GuestSurvey } from '@positive/contracts'

import { useErrorText } from '../../../shared/errors/error-text'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useDeclineSurvey, useSaveSurveySettings } from './hooks'

/** Крестик на карточке: отложить, отказаться или больше не получать опросов. */
export function SurveyRefusal({
  survey,
  onClose,
}: {
  survey: GuestSurvey
  onClose: () => void
}): ReactElement {
  const { id, locale, question } = survey
  const labels = SURVEY_BUTTONS[locale]
  const words = SURVEY_WORDS[locale]
  const errorText = useErrorText()
  const decline = useDeclineSurvey(id)
  const settings = useSaveSurveySettings()

  if (decline.isSuccess && decline.variables.mute) {
    return (
      <BottomSheet
        title={settings.isSuccess ? words.unmuted : words.muted}
        onClose={onClose}
        close={labels.done}
      >
        {settings.isSuccess ? null : (
          <button
            className="sheet__done"
            type="button"
            disabled={settings.isPending}
            onClick={() => {
              settings.mutate(true)
            }}
          >
            {labels.unmute}
          </button>
        )}
        <Failure error={settings.error} text={errorText} />
      </BottomSheet>
    )
  }

  const refuse = (mute: boolean): void => {
    decline.mutate({ mute }, mute ? {} : { onSuccess: onClose })
  }

  return (
    <BottomSheet title={question?.text ?? survey.venue} onClose={onClose} close={labels.close}>
      <button
        className="sheet__done"
        type="button"
        disabled={decline.isPending}
        onClick={() => {
          refuse(false)
        }}
      >
        {labels.decline}
      </button>
      <button
        className="survey-sheet__quiet"
        type="button"
        disabled={decline.isPending}
        onClick={() => {
          refuse(true)
        }}
      >
        {labels.mute}
      </button>
      <Failure error={decline.error} text={errorText} />
    </BottomSheet>
  )
}

export function Failure({
  error,
  text,
}: {
  error: Error | null
  text: (error: unknown) => string
}): ReactElement | null {
  return error === null ? null : (
    <p className="sheet__hint sheet__hint--error" role="alert">
      {text(error)}
    </p>
  )
}
