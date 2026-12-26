import { z } from 'zod'

/**
 * Опрос из уведомления: `/?venue={заведение}&survey={опрос}`. Гость мог ещё не войти —
 * номер ждёт карту в этой вкладке и открывается один раз.
 */
const KEY = 'positive.guest.survey'

export const rememberLinkedSurvey = (params: URLSearchParams): void => {
  const survey = z.uuid().safeParse(params.get('survey'))
  if (!survey.success) {
    return
  }
  try {
    window.sessionStorage.setItem(KEY, survey.data)
  } catch {
    // Не запомнили — опрос всё равно лежит карточкой на главной.
  }
}

export const takeLinkedSurvey = (): string | null => {
  try {
    const survey = window.sessionStorage.getItem(KEY)
    window.sessionStorage.removeItem(KEY)
    return survey
  } catch {
    return null
  }
}
