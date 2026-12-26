import { describe, expect, it } from 'vitest'

import { t } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { actionLabel } from './labels'

const ru = (key: TranslationKey): string => t(key)

describe('Подписи безопасности', () => {
  it('ДЕЙСТВИЕ АУДИТА — СЛОВАМИ, НЕИЗВЕСТНЫЙ КОД — КАК ЕСТЬ', () => {
    expect(actionLabel('STAFF_PIN_RESET', ru)).toBe(t('security.action.STAFF_PIN_RESET'))
    expect(actionLabel('SOMETHING_NEW', ru)).toBe('SOMETHING_NEW')
  })
})
