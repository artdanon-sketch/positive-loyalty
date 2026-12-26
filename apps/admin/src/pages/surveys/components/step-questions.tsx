import type { ReactElement } from 'react'
import {
  SURVEY_LOCALES,
  SURVEY_OPTION_MAX,
  SURVEY_OPTIONS_MAX,
  SURVEY_QUESTIONS_MAX,
  SURVEY_TEXT_MAX,
  SURVEY_TITLE_MAX,
  surveyText,
} from '@positive/contracts'
import type { SurveyLocale, SurveyQuestionKind } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { emptyQuestion, isTranslated, isUnwritten } from '../draft'
import type { QuestionDraft } from '../draft'
import { Chip, Glyph, Pick } from './fields'
import type { StepProps } from './survey-editor'

/** Шаг 1: название, язык и до пяти вопросов. Открыт один — остальные строкой. */

/** Имена языков — на них самих: их ищет тот, кто на нём читает. */
const LANGUAGES: Readonly<Record<SurveyLocale, string>> = {
  ru: 'Русский',
  en: 'English',
  th: 'ไทย',
}

const KINDS: ReadonlyArray<{ readonly value: SurveyQuestionKind; readonly label: TranslationKey }> =
  [
    { value: 'SINGLE', label: 'surveys.kind.SINGLE' },
    { value: 'MULTI', label: 'surveys.kind.MULTI' },
    { value: 'RATING', label: 'surveys.kind.RATING' },
  ]

export function StepQuestions({
  draft,
  onChange,
  locale,
  onLocale,
  open,
  onOpen,
}: StepProps & {
  /** На каком языке пишем сейчас. */
  readonly locale: SurveyLocale
  readonly onLocale: (locale: SurveyLocale) => void
  /** key открытого вопроса. */
  readonly open: number
  readonly onOpen: (key: number) => void
}): ReactElement {
  const t = useT()
  const { questions, sourceLocale } = draft
  const missing = SURVEY_LOCALES.filter(
    (item) => item !== sourceLocale && !isTranslated(draft, item),
  )

  const setQuestion = (next: QuestionDraft): void => {
    onChange({
      ...draft,
      questions: questions.map((question) => (question.key === next.key ? next : question)),
    })
  }

  return (
    <>
      <section className="panel">
        <div className="survey-top">
          <div className="field">
            <label className="field__label" htmlFor="survey-title">
              {t('surveys.title')}
            </label>
            <input
              className="field__input"
              id="survey-title"
              maxLength={SURVEY_TITLE_MAX}
              type="text"
              value={draft.title}
              onChange={(event) => {
                onChange({ ...draft, title: event.target.value })
              }}
            />
            <p className="field__hint">{t('surveys.titleHint')}</p>
          </div>

          <fieldset className="field survey-pick">
            <legend className="field__label">{t('surveys.language')}</legend>
            <div className="filter-chips">
              {SURVEY_LOCALES.map((item) => (
                <Chip
                  key={item}
                  isOn={item === locale}
                  onClick={() => {
                    onLocale(item)
                    // Ещё ничего не написано — это и есть язык опроса, а не перевод.
                    if (isUnwritten(draft)) {
                      onChange({ ...draft, sourceLocale: item })
                    }
                  }}
                >
                  {LANGUAGES[item]}
                </Chip>
              ))}
            </div>
            <p className="field__hint">
              {isUnwritten(draft)
                ? null
                : missing.length === 0
                  ? t('surveys.languageAll')
                  : fill(t('surveys.languageMissing'), {
                      missing: missing.map((item) => LANGUAGES[item]).join(', '),
                      source: LANGUAGES[sourceLocale],
                    })}
            </p>
          </fieldset>
        </div>
      </section>

      {questions.map((question, index) =>
        question.key === open ? (
          <OpenQuestion
            key={question.key}
            question={question}
            number={index + 1}
            locale={locale}
            sourceLocale={sourceLocale}
            onChange={setQuestion}
            onRemove={
              questions.length === 1
                ? null
                : () => {
                    const rest = questions.filter((item) => item.key !== question.key)
                    onChange({ ...draft, questions: rest })
                    onOpen(rest[Math.min(index, rest.length - 1)]?.key ?? 0)
                  }
            }
          />
        ) : (
          <button
            key={question.key}
            className="panel survey-question"
            type="button"
            aria-expanded={false}
            onClick={() => {
              onOpen(question.key)
            }}
          >
            <span className="survey-question__n">{index + 1}</span>
            <span className="survey-question__text">
              <b>
                {surveyText(question.texts, locale, sourceLocale) || t('surveys.question.empty')}
              </b>
              <span>
                {t(`surveys.about.${question.kind}`)}
                {question.allowOwn && question.kind !== 'RATING'
                  ? `, ${t('surveys.about.own')}`
                  : null}
              </span>
            </span>
            <Glyph name="down" />
          </button>
        ),
      )}

      {questions.length < SURVEY_QUESTIONS_MAX ? (
        <button
          className="survey-add"
          type="button"
          onClick={() => {
            const key = Math.max(0, ...questions.map((question) => question.key)) + 1
            onChange({ ...draft, questions: [...questions, emptyQuestion(key)] })
            onOpen(key)
          }}
        >
          <Glyph name="plus" />
          {t('surveys.question.add')}
          <span>
            {fill(t('surveys.question.count'), { n: questions.length, max: SURVEY_QUESTIONS_MAX })}
          </span>
        </button>
      ) : null}
    </>
  )
}

function OpenQuestion({
  question,
  number,
  locale,
  sourceLocale,
  onChange,
  onRemove,
}: {
  question: QuestionDraft
  number: number
  locale: SurveyLocale
  sourceLocale: SurveyLocale
  onChange: (question: QuestionDraft) => void
  /** null — вопрос последний, удалять нечего. */
  onRemove: (() => void) | null
}): ReactElement {
  const t = useT()
  const id = `survey-q${String(question.key)}`
  /** Пишем перевод — исходный текст виден подсказкой в поле. */
  const original = (texts: QuestionDraft['texts']): string =>
    locale === sourceLocale ? '' : (texts[sourceLocale] ?? '')

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <div className="survey-question__head">
        <span className="survey-question__n survey-question__n--on">{number}</span>
        <h2 className="constructor__section" id={`${id}-title`}>
          {fill(t('surveys.question.number'), { n: number })}
        </h2>
        {onRemove === null ? null : (
          <button className="survey-link" type="button" onClick={onRemove}>
            {t('surveys.question.remove')}
          </button>
        )}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={id}>
          {t('surveys.question.text')}
        </label>
        <input
          className="field__input"
          id={id}
          maxLength={SURVEY_TEXT_MAX}
          placeholder={original(question.texts)}
          type="text"
          value={question.texts[locale] ?? ''}
          onChange={(event) => {
            onChange({ ...question, texts: { ...question.texts, [locale]: event.target.value } })
          }}
        />
      </div>

      <Pick
        label={t('surveys.kind')}
        options={KINDS.map((kind) => ({ value: kind.value, label: t(kind.label) }))}
        isOn={(kind) => kind === question.kind}
        onPick={(kind) => {
          onChange({
            ...question,
            kind,
            options: question.options.length > 0 ? question.options : emptyQuestion(0).options,
          })
        }}
      />

      {question.kind === 'RATING' ? null : (
        <>
          <fieldset className="field survey-pick">
            <legend className="field__label">{t('surveys.options')}</legend>
            <div className="survey-options">
              {question.options.map((option, index) => (
                <div className="survey-option" key={option.id}>
                  <input
                    className="field__input"
                    aria-label={fill(t('surveys.option'), { n: index + 1 })}
                    maxLength={SURVEY_OPTION_MAX}
                    placeholder={original(option.texts)}
                    type="text"
                    value={option.texts[locale] ?? ''}
                    onChange={(event) => {
                      const texts = { ...option.texts, [locale]: event.target.value }
                      onChange({
                        ...question,
                        options: question.options.map((item) =>
                          item.id === option.id ? { ...item, texts } : item,
                        ),
                      })
                    }}
                  />
                  <button
                    className="survey-option__remove"
                    type="button"
                    aria-label={fill(t('surveys.optionRemove'), { n: index + 1 })}
                    onClick={() => {
                      onChange({
                        ...question,
                        options: question.options.filter((item) => item.id !== option.id),
                      })
                    }}
                  >
                    <Glyph name="close" />
                  </button>
                </div>
              ))}
            </div>
            {question.options.length < SURVEY_OPTIONS_MAX ? (
              <button
                className="survey-link"
                type="button"
                onClick={() => {
                  const next = Math.max(0, ...question.options.map((option) => option.id)) + 1
                  onChange({
                    ...question,
                    options: [...question.options, { id: next, texts: {} }],
                  })
                }}
              >
                <Glyph name="plus" />
                {t('surveys.optionAdd')}
              </button>
            ) : null}
          </fieldset>

          <label className="field field--check survey-own">
            <input
              type="checkbox"
              checked={question.allowOwn}
              onChange={(event) => {
                onChange({ ...question, allowOwn: event.target.checked })
              }}
            />
            <span>{t('surveys.allowOwn')}</span>
          </label>
        </>
      )}
    </section>
  )
}
