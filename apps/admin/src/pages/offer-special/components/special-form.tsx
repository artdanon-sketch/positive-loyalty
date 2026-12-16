import { useId } from 'react'
import type { ReactElement } from 'react'
import { specialBaht } from '@positive/contracts'
import type { OfferVenues } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { useLocale, useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { WEEKDAYS } from '../../offer-new/labels'
import { freeCheck, giverOf, SAME_VENUE } from '../draft'
import type { SpecialDraft, SpecialGift, SpecialStart } from '../draft'
import { MessageField } from './message-field'

/**
 * Настройка спецпредложения одним экраном. Порядок — вопросы владельца: за что, что дарим,
 * когда, где, сколько раз и что написать гостю (макет утверждён 16.12.2026).
 */

type TextField = Exclude<
  {
    [K in keyof SpecialDraft]: SpecialDraft[K] extends string ? K : never
  }[keyof SpecialDraft],
  'giftKind' | 'start' | 'dishId' | 'validIn'
>

const GIFTS: ReadonlyArray<{ id: SpecialGift; label: TranslationKey }> = [
  { id: 'FIXED_OFF', label: 'special.gift.FIXED_OFF' },
  { id: 'PERCENT_OFF', label: 'special.gift.PERCENT_OFF' },
  { id: 'FREE_ITEM', label: 'special.gift.FREE_ITEM' },
]

const STARTS: ReadonlyArray<{ id: SpecialStart; label: TranslationKey }> = [
  { id: 'NOW', label: 'special.start.NOW' },
  { id: 'TOMORROW', label: 'special.start.TOMORROW' },
  { id: 'LATER', label: 'special.start.LATER' },
]

const toggled = <T,>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((other) => other !== item) : [...list, item]

export function SpecialForm({
  draft,
  venues,
  onChange,
}: {
  draft: SpecialDraft
  venues: OfferVenues['items']
  onChange: (next: SpecialDraft) => void
}): ReactElement {
  const t = useT()
  const lang = useLocale() === 'ru' ? 'ru' : 'en'
  const set = (patch: Partial<SpecialDraft>): void => {
    onChange({ ...draft, ...patch })
  }

  const input = (
    field: TextField,
    options: {
      mode?: 'text' | 'decimal' | 'numeric'
      type?: 'text' | 'time' | 'date'
      hint?: string
    } = {},
  ): ReactElement => (
    <div className="field">
      <label className="field__label" htmlFor={`special-${field}`}>
        {t(`special.field.${field}`)}
      </label>
      <input
        id={`special-${field}`}
        className="field__input"
        type={options.type ?? 'text'}
        inputMode={options.mode ?? 'text'}
        autoComplete="off"
        value={draft[field]}
        onChange={(event) => {
          onChange({ ...draft, [field]: event.target.value })
        }}
      />
      {options.hint === undefined ? null : <span className="field__hint">{options.hint}</span>}
    </div>
  )

  const free = freeCheck(draft)
  const dishes = venues.find((venue) => venue.tenantId === giverOf(draft))?.dishes ?? []

  return (
    <>
      <section className="panel">
        <h2 className="constructor__section">{t('special.section.what')}</h2>
        <div className="panel__grid">
          {input('minPaid', { mode: 'decimal', hint: t('special.hint.minPaid') })}
          {input('title', { hint: t('special.hint.title') })}
        </div>

        <Pick
          label={t('special.field.giftKind')}
          options={GIFTS.map(({ id, label }) => ({ id, label: t(label) }))}
          chosen={[draft.giftKind]}
          onPick={(giftKind) => {
            set({ giftKind })
          }}
        />

        <div className="panel__grid">
          {draft.giftKind === 'FIXED_OFF' ? input('giftAmount', { mode: 'decimal' }) : null}
          {draft.giftKind === 'PERCENT_OFF' ? (
            <>
              {input('giftPercent', { mode: 'numeric' })}
              {input('giftMaxDiscount', { mode: 'decimal' })}
            </>
          ) : null}
          {draft.giftKind === 'FREE_ITEM' ? (
            <div className="field">
              <label className="field__label" htmlFor="special-dish">
                {t('special.field.dish')}
              </label>
              <select
                id="special-dish"
                className="field__input"
                value={dishes.some((dish) => dish.id === draft.dishId) ? draft.dishId : ''}
                onChange={(event) => {
                  set({ dishId: event.target.value })
                }}
              >
                <option value="">{t('special.dish.pick')}</option>
                {dishes.map((dish) => (
                  <option key={dish.id} value={dish.id}>
                    {dish.name}
                  </option>
                ))}
              </select>
              <span className="field__hint">{t('special.hint.dish')}</span>
            </div>
          ) : null}
          {input('useMinCheck', { mode: 'decimal' })}
        </div>
        {free === null ? null : (
          <p className="special-tip" role="note">
            {fill(t('special.tip.free'), { amount: specialBaht(free, lang) })}
          </p>
        )}
      </section>

      <section className="panel">
        <h2 className="constructor__section">{t('special.section.when')}</h2>
        <Pick
          label={t('special.field.start')}
          options={STARTS.map(({ id, label }) => ({ id, label: t(label) }))}
          chosen={[draft.start]}
          onPick={(start) => {
            set({ start })
          }}
        />
        <div className="panel__grid">
          {draft.start === 'LATER' ? input('startsInDays', { mode: 'numeric' }) : null}
          {input('validityDays', { mode: 'numeric' })}
          {input('timeFrom', { type: 'time' })}
          {input('timeTo', { type: 'time' })}
        </div>
        <fieldset className="term-form__group">
          <legend className="field__label">{t('special.field.weekdays')}</legend>
          <div className="weekdays">
            {WEEKDAYS.map(({ day, label }) => {
              const on = draft.weekdays.includes(day)

              return (
                <button
                  key={day}
                  className={on ? 'chip chip--good weekday' : 'chip chip--neutral weekday'}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    set({ weekdays: toggled(draft.weekdays, day) })
                  }}
                >
                  {t(label)}
                </button>
              )
            })}
          </div>
          <span className="field__hint">{t('special.hint.weekdays')}</span>
        </fieldset>
      </section>

      <section className="panel">
        <h2 className="constructor__section">{t('special.section.where')}</h2>
        {venues.length < 2 ? (
          <p className="field__hint">{t('special.hint.oneVenue')}</p>
        ) : (
          <>
            <Pick
              label={t('special.field.buyIn')}
              options={venues.map((venue) => ({ id: venue.tenantId, label: venue.brandName }))}
              chosen={draft.buyIn}
              onPick={(id) => {
                set({ buyIn: toggled(draft.buyIn, id) })
              }}
            />
            <Pick
              label={t('special.field.validIn')}
              options={[
                { id: SAME_VENUE, label: t('special.validIn.same') },
                ...venues.map((venue) => ({ id: venue.tenantId, label: venue.brandName })),
              ]}
              chosen={[draft.validIn]}
              onPick={(validIn) => {
                set({ validIn })
              }}
            />
            <span className="field__hint">{t('special.hint.validIn')}</span>
          </>
        )}
        <div className="panel__grid">
          {input('perGuestQty', { mode: 'numeric' })}
          {input('totalQty', { mode: 'numeric' })}
          {input('endsOn', { type: 'date' })}
        </div>
      </section>

      <MessageField draft={draft} onChange={onChange} />
    </>
  )
}

/** Выбор кнопками: один или несколько — решает вызывающий. */
function Pick<Id extends string>({
  label,
  options,
  chosen,
  onPick,
}: {
  label: string
  options: ReadonlyArray<{ readonly id: Id; readonly label: string }>
  chosen: readonly Id[]
  onPick: (id: Id) => void
}): ReactElement {
  const id = useId()

  return (
    <div className="field" role="group" aria-labelledby={id}>
      <span className="field__label" id={id}>
        {label}
      </span>
      <div className="choice special-choice">
        {options.map((option) => {
          const on = chosen.includes(option.id)

          return (
            <button
              key={option.id}
              className={on ? 'choice__option choice__option--on' : 'choice__option'}
              type="button"
              aria-pressed={on}
              onClick={() => {
                onPick(option.id)
              }}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
