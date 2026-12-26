import type { SurveyLocale } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n'
import type { QuestionDraft, SurveyDraft } from './draft'

/**
 * Заготовки. Тексты — на языке бэк-офиса: перевод, который владелец не видел и не проверил,
 * разошёлся бы с исходным после первой же правки вопроса.
 */

export const TEMPLATES = ['lunch', 'menu', 'source', 'country'] as const
export type TemplateId = (typeof TEMPLATES)[number]

interface Shape {
  readonly kind: QuestionDraft['kind']
  readonly allowOwn: boolean
  /** Сколько вариантов написано в словаре. */
  readonly options: number
}

const SHAPES: Readonly<Record<TemplateId, readonly Shape[]>> = {
  lunch: [
    { kind: 'RATING', allowOwn: false, options: 0 },
    { kind: 'MULTI', allowOwn: true, options: 4 },
    { kind: 'SINGLE', allowOwn: true, options: 4 },
  ],
  menu: [{ kind: 'SINGLE', allowOwn: true, options: 4 }],
  source: [{ kind: 'SINGLE', allowOwn: true, options: 5 }],
  country: [{ kind: 'SINGLE', allowOwn: true, options: 5 }],
}

export const templateDraft = (
  id: string | null,
  locale: SurveyLocale,
  t: (key: TranslationKey) => string,
): Pick<SurveyDraft, 'title' | 'questions'> | undefined => {
  const template = TEMPLATES.find((item) => item === id)
  if (template === undefined) {
    return undefined
  }
  const text = (path: string) => ({
    [locale]: t(`surveys.template.${template}.${path}` as TranslationKey),
  })

  return {
    title: t(`surveys.template.${template}.name`),
    questions: SHAPES[template].map(({ options, ...shape }, index) => ({
      ...shape,
      key: index + 1,
      texts: text(`q${String(index + 1)}`),
      options: Array.from({ length: options }, (_, at) => ({
        id: at + 1,
        texts: text(`q${String(index + 1)}.${String(at + 1)}`),
      })),
    })),
  }
}
