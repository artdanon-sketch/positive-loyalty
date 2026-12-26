import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { VisitServiceInput, visitText } from '@positive/contracts'
import type { VisitService, VisitText } from '@positive/contracts'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { useLocale, useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { optionKey, useSaveVisitService } from '../hooks'

const EMPTY: VisitText = { ru: '', en: '', th: '' }
const LANGS = ['en', 'ru', 'th'] as const

interface OptionDraft {
  /** null — вариант ещё не сохранён, ключ дадим при записи. */
  readonly key: string | null
  /** Минуты, с которыми вариант сохранён. */
  readonly saved: string
  readonly minutes: string
  readonly label: VisitText
  readonly price: string
}

const NEW_OPTION: OptionDraft = { key: null, saved: '', minutes: '', label: EMPTY, price: '' }

/** Что ввёл владелец → услуга; null — чего-то не хватает. */
const readDraft = (
  draft: Omit<VisitServiceInput, 'options'>,
  options: readonly OptionDraft[],
): VisitServiceInput | null => {
  const taken = options.flatMap(({ key }) => (key === null ? [] : [key]))
  const read = options.map((option) => {
    const minutes = option.minutes.trim() === '' ? null : Number(option.minutes)
    // Другая длительность — другой вариант: по ключу складываются отметки, и девять прежних
    // по 90 минут подарили бы 120.
    const kept = option.minutes.trim() === option.saved ? option.key : null
    const key = kept ?? optionKey(minutes, taken)
    taken.push(key)
    return {
      key,
      minutes,
      label: LANGS.every((lang) => option.label[lang].trim() === '') ? null : option.label,
      price: bahtToMinor(option.price) ?? -1,
    }
  })
  const parsed = VisitServiceInput.safeParse({ ...draft, options: read })

  return parsed.success ? parsed.data : null
}

export function ServiceForm({
  service,
  nextOrder,
  sections,
  onClose,
}: {
  service: VisitService | null
  nextOrder: number
  /** Разделы прочих услуг: имя раздела набирают один раз. */
  sections: readonly VisitText[]
  onClose: () => void
}): ReactElement {
  const t = useT()
  const locale = useLocale()
  const save = useSaveVisitService()
  const [draft, setDraft] = useState<Omit<VisitServiceInput, 'options'>>(() =>
    service === null
      ? { section: EMPTY, name: EMPTY, counts: true, isActive: true, sortOrder: nextOrder }
      : {
          section: service.section,
          name: service.name,
          counts: service.counts,
          isActive: service.isActive,
          sortOrder: service.sortOrder,
        },
  )
  const [options, setOptions] = useState<readonly OptionDraft[]>(() =>
    service === null
      ? [NEW_OPTION]
      : service.options.map((option) => ({
          key: option.key,
          saved: option.minutes === null ? '' : String(option.minutes),
          minutes: option.minutes === null ? '' : String(option.minutes),
          label: option.label ?? EMPTY,
          price: String(option.price / 100),
        })),
  )
  const [wrong, setWrong] = useState(false)

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const input = readDraft(draft, options)
    setWrong(input === null)
    if (input !== null) {
      save.mutate({ id: service?.id ?? null, input }, { onSuccess: onClose })
    }
  }

  const setOption = (index: number, patch: Partial<OptionDraft>): void => {
    setOptions(options.map((option, at) => (at === index ? { ...option, ...patch } : option)))
  }
  const known = new Map(sections.map((section) => [section.en, section]))

  return (
    <form className="panel" aria-labelledby="visit-service" onSubmit={submit}>
      <h2 className="panel__title" id="visit-service">
        {service === null ? t('visitCard.service.new') : visitText(service.name, locale)}
      </h2>

      <Texts
        title="visitCard.field.section"
        value={draft.section}
        options={[...known.keys()]}
        onChange={(section) => {
          // Набрали готовый раздел — остальные языки подставятся сами.
          setDraft({
            ...draft,
            section: section.en === draft.section.en ? section : (known.get(section.en) ?? section),
          })
        }}
      />
      <Texts
        title="visitCard.field.name"
        value={draft.name}
        onChange={(name) => {
          setDraft({ ...draft, name })
        }}
      />

      <fieldset className="visit-options">
        <legend className="field__label">{t('visitCard.field.options')}</legend>
        {options.map((option, index) => (
          <div className="visit-options__row" key={option.key ?? `new-${index}`}>
            <Cell
              label={t('visitCard.field.minutes')}
              value={option.minutes}
              numeric
              onChange={(minutes) => {
                setOption(index, { minutes })
              }}
            />
            <Cell
              label={t('visitCard.field.price')}
              value={option.price}
              numeric
              onChange={(price) => {
                setOption(index, { price })
              }}
            />
            {LANGS.map((lang) => (
              <Cell
                key={lang}
                label={`${t('visitCard.field.label')} ${t(`visitCard.lang.${lang}`)}`}
                value={option.label[lang]}
                onChange={(text) => {
                  setOption(index, { label: { ...option.label, [lang]: text } })
                }}
              />
            ))}
            {options.length === 1 ? null : (
              <button
                className="button"
                type="button"
                onClick={() => {
                  setOptions(options.filter((_, at) => at !== index))
                }}
              >
                {t('visitCard.option.remove')}
              </button>
            )}
          </div>
        ))}
        {options.length >= 10 ? null : (
          <button
            className="button"
            type="button"
            onClick={() => {
              setOptions([...options, NEW_OPTION])
            }}
          >
            {t('visitCard.option.add')}
          </button>
        )}
      </fieldset>

      <Cell
        label={t('visitCard.field.order')}
        value={String(draft.sortOrder)}
        numeric
        onChange={(value) => {
          setDraft({ ...draft, sortOrder: Number(value) || 0 })
        }}
      />
      <Check
        label={t('visitCard.service.counts')}
        checked={draft.counts}
        onChange={(counts) => {
          setDraft({ ...draft, counts })
        }}
      />
      <Check
        label={t('visitCard.service.active')}
        checked={draft.isActive}
        onChange={(isActive) => {
          setDraft({ ...draft, isActive })
        }}
      />

      {wrong || save.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {wrong ? t('visitCard.service.wrong') : save.error?.message}
        </p>
      ) : null}
      <div className="panel__actions">
        <button className="button button--primary" type="submit" disabled={save.isPending}>
          {save.isPending ? t('common.saving') : t('visitCard.save')}
        </button>
        <button className="button" type="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}

function Texts({
  title,
  value,
  options,
  onChange,
}: {
  title: TranslationKey
  value: VisitText
  options?: readonly string[]
  onChange: (value: VisitText) => void
}): ReactElement {
  const t = useT()

  return (
    <div className="visit-texts" role="group" aria-label={t(title)}>
      {LANGS.map((lang) => (
        <Cell
          key={lang}
          label={`${t(title)} ${t(`visitCard.lang.${lang}`)}`}
          value={value[lang]}
          {...(lang === 'en' && options !== undefined ? { options } : {})}
          onChange={(text) => {
            onChange({ ...value, [lang]: text })
          }}
        />
      ))}
    </div>
  )
}

function Cell({
  label,
  value,
  numeric = false,
  options,
  onChange,
}: {
  label: string
  value: string
  numeric?: boolean
  options?: readonly string[]
  onChange: (value: string) => void
}): ReactElement {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="field__input"
        type="text"
        inputMode={numeric ? 'decimal' : 'text'}
        autoComplete="off"
        maxLength={120}
        {...(options === undefined ? {} : { list: 'visit-sections' })}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      {options === undefined ? null : (
        <datalist id="visit-sections">
          {options.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      )}
    </label>
  )
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}): ReactElement {
  return (
    <label className="field field--check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked)
        }}
      />
      <span>{label}</span>
    </label>
  )
}
