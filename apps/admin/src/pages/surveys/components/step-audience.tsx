import type { ReactElement } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import type { SurveyPreview, SurveySendMode } from '@positive/contracts'

import { useAuth } from '../../../shared/auth/auth-context'
import { fill } from '../../../shared/format/fill'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { useTags } from '../../../shared/tags/hooks'
import { AUDIENCE_SEGMENTS } from '../../reviews/broadcast-draft'
import { inDays } from '../draft'
import { Chip, Pick } from './fields'
import type { StepProps } from './survey-editor'

/** Шаг 2: чьи гости, какие именно и когда. Цифры — сразу, как в рассылках. */

const MODES: ReadonlyArray<{ readonly value: SurveySendMode; readonly label: TranslationKey }> = [
  { value: 'NOW', label: 'surveys.when.NOW' },
  { value: 'AT', label: 'surveys.when.AT' },
]

export function StepAudience({
  draft,
  options,
  onChange,
  preview,
}: StepProps & { readonly preview: UseQueryResult<SurveyPreview, Error> }): ReactElement {
  const t = useT()
  const { venueIds, audience } = draft

  return (
    <>
      <section className="panel">
        <h2 className="constructor__section">{t('surveys.who')}</h2>
        {options.venues.length > 1 ? (
          <Pick
            label={t('surveys.venues')}
            hint={t('surveys.venuesHint')}
            options={options.venues.map((venue) => ({
              value: venue.tenantId,
              label: venue.brandName,
            }))}
            isOn={(id) => venueIds.includes(id)}
            onPick={(id) => {
              const next = options.venues
                .map((venue) => venue.tenantId)
                .filter((item) => (item === id) !== venueIds.includes(item))
              onChange({
                ...draft,
                venueIds: next,
                // Метка своя у каждого заведения: с другими она не найдёт никого.
                audience: audience.tag === undefined ? audience : {},
              })
            }}
          />
        ) : null}

        <Segments draft={draft} options={options} onChange={onChange} />

        {venueIds.length === 0 ? null : preview.isError ? (
          <p className="state__hint state__hint--error" role="alert">
            {preview.error.message}
          </p>
        ) : preview.data === undefined ? (
          <p className="state__hint" role="status">
            {t('broadcasts.preview.counting')}
          </p>
        ) : (
          <Numbers preview={preview.data} />
        )}
      </section>

      <section className="panel">
        <h2 className="constructor__section">{t('surveys.when')}</h2>
        <Pick
          label={t('surveys.send')}
          hint={t('surveys.sendHint')}
          options={MODES.map((mode) => ({ value: mode.value, label: t(mode.label) }))}
          isOn={(mode) => mode === draft.sendMode}
          onPick={(sendMode) => {
            onChange({
              ...draft,
              sendMode,
              startsAt: draft.startsAt === '' ? inDays(1, 11) : draft.startsAt,
            })
          }}
        />
        {draft.sendMode === 'AT' ? (
          <Moment
            id="survey-starts"
            label={t('surveys.startsAt')}
            value={draft.startsAt}
            onChange={(startsAt) => {
              onChange({ ...draft, startsAt })
            }}
          />
        ) : null}
        <Moment
          id="survey-ends"
          label={t('surveys.endsAt')}
          hint={t('surveys.endsHint')}
          value={draft.endsAt}
          onChange={(endsAt) => {
            onChange({ ...draft, endsAt })
          }}
        />
      </section>
    </>
  )
}

function Segments({ draft, options, onChange }: StepProps): ReactElement {
  const t = useT()
  const { session } = useAuth()
  const { audience, venueIds } = draft
  // Справочник меток — открытого заведения. Других он не касается.
  const canTag =
    venueIds.length === 1 && venueIds[0] === session?.subject.tenantId && options.venues.length > 0
  const tags = useTags().data ?? []

  return (
    <fieldset className="field survey-pick">
      <legend className="field__label">{t('surveys.audience')}</legend>
      <div className="filter-chips">
        {AUDIENCE_SEGMENTS.map((segment) => (
          <Chip
            key={segment.id}
            isOn={JSON.stringify(segment.audience) === JSON.stringify(audience)}
            onClick={() => {
              onChange({ ...draft, audience: segment.audience })
            }}
          >
            {t(`surveys.segment.${segment.id}`)}
          </Chip>
        ))}
        {canTag && tags.length > 0 ? (
          <Chip
            isOn={audience.tag !== undefined}
            onClick={() => {
              onChange({ ...draft, audience: { tag: tags[0]?.id } })
            }}
          >
            {t('surveys.audience.tag')}
          </Chip>
        ) : null}
      </div>
      {audience.tag === undefined ? null : (
        <select
          className="field__input"
          aria-label={t('surveys.audience.tag')}
          value={audience.tag}
          onChange={(event) => {
            onChange({ ...draft, audience: { tag: event.target.value } })
          }}
        >
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      )}
    </fieldset>
  )
}

function Numbers({ preview }: { preview: SurveyPreview }): ReactElement {
  const t = useT()
  const rows: ReadonlyArray<readonly [TranslationKey, number]> = [
    ['broadcasts.preview.found', preview.found],
    ['broadcasts.preview.willReceive', preview.willReceive],
    ['broadcasts.preview.tired', preview.tired],
    ['broadcasts.preview.unreachable', preview.unreachable],
  ]

  return (
    <>
      <dl className="broadcast-stats survey-numbers">
        {rows.map(([label, value]) => (
          <div className="broadcast-stats__item" key={label}>
            <dt className="broadcast-stats__label">{t(label)}</dt>
            <dd
              className={
                label === 'broadcasts.preview.willReceive'
                  ? 'broadcast-stats__value survey-numbers__main'
                  : 'broadcast-stats__value'
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {preview.optedOut > 0 ? (
        <p className="field__hint">{fill(t('surveys.optedOut'), { n: preview.optedOut })}</p>
      ) : null}
      {preview.control > 0 ? (
        <p className="field__hint">{fill(t('surveys.control'), { n: preview.control })}</p>
      ) : null}
    </>
  )
}

function Moment({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
}): ReactElement {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        type="datetime-local"
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      {hint === undefined ? null : <p className="field__hint">{hint}</p>}
    </div>
  )
}
