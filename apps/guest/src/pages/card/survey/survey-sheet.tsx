import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import {
  SURVEY_BUTTONS,
  SURVEY_OWN_ANSWER_MAX,
  SURVEY_WORDS,
  surveyBalanceText,
  surveyGiftLaterText,
  surveyGiftsOverText,
  surveyHintText,
  surveyNumberText,
  surveyThanksText,
} from '@positive/contracts'
import type { GuestSurvey, SurveyAnswerInput } from '@positive/contracts'

import { ApiError } from '../../../shared/api/api-client'
import { useErrorText } from '../../../shared/errors/error-text'
import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useWallet } from '../hooks'
import { useAnswerSurvey, useSurvey } from './hooks'
import { Failure } from './survey-refusal'

/** Вопросы опроса один за другим и «спасибо» в конце. docs/02, раздел 5.22. */

type Asked = NonNullable<GuestSurvey['question']>

interface Draft {
  readonly position: number
  readonly optionIds: readonly number[]
  readonly rating: number | null
  /** null — «Свой ответ» не выбран. */
  readonly text: string | null
}

const blank = (position: number): Draft => ({ position, optionIds: [], rating: null, text: null })

export function SurveySheet({
  id,
  first,
  onClose,
}: {
  id: string
  /** Что уже видно на карточке; null — опрос открыли по ссылке. */
  first: GuestSurvey | null
  onClose: () => void
}): ReactElement {
  const t = useT()
  const errorText = useErrorText()
  const screen = useLocale()
  const survey = useSurvey(id, first)
  const answer = useAnswerSurvey(id)
  const [draft, setDraft] = useState(blank(0))
  /** Гость прочёл «подарки закончились» и согласился отвечать так. */
  const [withoutGift, setWithoutGift] = useState(false)

  if (survey.data === undefined) {
    const missing = survey.error instanceof ApiError && survey.error.status === 404
    return (
      <BottomSheet
        title={
          missing
            ? SURVEY_WORDS[screen].closed
            : survey.isError
              ? errorText(survey.error)
              : t('history.loading')
        }
        onClose={onClose}
      >
        {null}
      </BottomSheet>
    )
  }

  const data = survey.data
  const { locale, outcome, question, venue } = data
  const labels = SURVEY_BUTTONS[locale]

  if (question === null) {
    return <Finish survey={data} at={survey.dataUpdatedAt} onClose={onClose} />
  }

  if (outcome === 'GIFTS_OVER' && !(withoutGift && data.canGoOn)) {
    const [, ...lines] = surveyGiftsOverText(
      {
        venue,
        limit: data.giftLimit ?? 0,
        questions: data.total,
        canGoOn: data.canGoOn,
      },
      locale,
    ).split('\n')
    return (
      <BottomSheet
        title={venue}
        onClose={onClose}
        close={data.canGoOn ? labels.later : labels.done}
      >
        <Lines lines={lines} />
        {data.canGoOn ? (
          <button
            className="sheet__done"
            type="button"
            onClick={() => {
              setWithoutGift(true)
            }}
          >
            {labels.goOn}
          </button>
        ) : null}
      </BottomSheet>
    )
  }

  const mine = draft.position === question.position ? draft : blank(question.position)
  const input = inputOf(question, mine)
  const last = question.position + 1 === data.total

  return (
    <BottomSheet
      head={<Progress position={question.position} survey={data} />}
      title={question.text}
      sub={surveyHintText(question.kind, locale)}
      onClose={onClose}
      close={labels.close}
    >
      <Options question={question} draft={mine} own={labels.own} onChange={setDraft} />
      <Failure error={answer.error} text={errorText} />
      <button
        className="sheet__done"
        type="button"
        disabled={input === null || answer.isPending}
        onClick={() => {
          if (input !== null) {
            answer.mutate(withoutGift ? { ...input, withoutGift } : input)
          }
        }}
      >
        {last ? labels.done : labels.next}
      </button>
    </BottomSheet>
  )
}

function Progress({
  position,
  survey: { total, locale },
}: {
  position: number
  survey: GuestSurvey
}): ReactElement {
  const label = useRef<HTMLParagraphElement>(null)
  const shown = useRef(position)

  // Следующий вопрос — на том же листе: читалка узнаёт о нём, когда фокус встал на номер.
  useEffect(() => {
    if (shown.current !== position) {
      shown.current = position
      label.current?.focus()
    }
  }, [position])

  return (
    <>
      <span className="survey-sheet__bars" aria-hidden="true">
        {Array.from({ length: total }, (_, at) => (
          <i key={at} data-on={at <= position} />
        ))}
      </span>
      <p ref={label} className="survey-sheet__number" tabIndex={-1}>
        {surveyNumberText({ position, total }, locale)}
      </p>
    </>
  )
}

function Options({
  question,
  draft,
  own,
  onChange,
}: {
  question: Asked
  draft: Draft
  own: string
  onChange: (draft: Draft) => void
}): ReactElement {
  const { kind, options, allowOwn, text } = question

  if (kind === 'RATING') {
    return (
      <div className="survey-sheet__scale" role="group" aria-label={text}>
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={draft.rating === value}
            onClick={() => {
              onChange({ ...draft, rating: value })
            }}
          >
            {value}
          </button>
        ))}
      </div>
    )
  }

  const several = kind === 'MULTI'
  const toggle = (id: number): void => {
    const isOn = draft.optionIds.includes(id)
    onChange(
      several
        ? {
            ...draft,
            optionIds: isOn
              ? draft.optionIds.filter((item) => item !== id)
              : [...draft.optionIds, id],
          }
        : { ...draft, optionIds: [id], text: null },
    )
  }

  return (
    <div className="survey-sheet__options" role="group" aria-label={text}>
      {options.map((option) => (
        <Choice
          key={option.id}
          label={option.text}
          several={several}
          isOn={draft.optionIds.includes(option.id)}
          onPick={() => {
            toggle(option.id)
          }}
        />
      ))}
      {allowOwn ? (
        <Choice
          label={own}
          several={several}
          isOn={draft.text !== null}
          onPick={() => {
            onChange(
              several
                ? { ...draft, text: draft.text === null ? '' : null }
                : { ...draft, optionIds: [], text: draft.text ?? '' },
            )
          }}
        />
      ) : null}
      {draft.text === null ? null : (
        <textarea
          className="survey-sheet__own"
          aria-label={own}
          rows={3}
          maxLength={SURVEY_OWN_ANSWER_MAX}
          value={draft.text}
          onChange={(event) => {
            onChange({ ...draft, text: event.target.value })
          }}
        />
      )}
    </div>
  )
}

function Choice({
  label,
  several,
  isOn,
  onPick,
}: {
  label: string
  several: boolean
  isOn: boolean
  onPick: () => void
}): ReactElement {
  return (
    <button className="survey-choice" type="button" aria-pressed={isOn} onClick={onPick}>
      <span>{label}</span>
      <i className={several ? 'survey-choice__box' : 'survey-choice__dot'} aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M6 12.5l4 4 8-9" />
        </svg>
      </i>
    </button>
  )
}

/** Опрос пройден, закрыт или гость от него отказался. */
function Finish({
  survey,
  at,
  onClose,
}: {
  survey: GuestSurvey
  /** Когда узнали о подарке: баланс, прочитанный раньше, его ещё не видел. */
  at: number
  onClose: () => void
}): ReactElement {
  const { outcome, locale, venue, gift, giftState, tenantId } = survey
  const format = useFormat()
  const wallet = useWallet()
  const words = SURVEY_WORDS[locale]
  const given = giftState === 'GIVEN' ? gift : null
  const balance =
    given?.kind === 'POINTS' && wallet.dataUpdatedAt > at
      ? wallet.data?.memberships.find((item) => item.tenantId === tenantId)?.points
      : undefined

  const [title = '', ...lines] = (
    outcome === 'DECLINED'
      ? words.declined
      : outcome !== 'DONE'
        ? words.closed
        : giftState === 'LATER'
          ? surveyGiftLaterText(venue, locale)
          : surveyThanksText({ venue, gift: given }, locale)
  ).split('\n')

  return (
    <BottomSheet title={title} onClose={onClose}>
      {given?.kind === 'POINTS' ? (
        <b className="survey-sheet__gift" aria-hidden="true" data-numeric="">
          +{format.pointsNumber(given.amount)}
        </b>
      ) : null}
      <Lines
        lines={balance === undefined ? lines : [...lines, surveyBalanceText(balance, locale)]}
      />
    </BottomSheet>
  )
}

function Lines({ lines }: { lines: readonly string[] }): ReactElement {
  return (
    <div role="status">
      {lines
        .filter((line) => line !== '')
        .map((line) => (
          <p key={line} className="survey-sheet__line">
            {line}
          </p>
        ))}
    </div>
  )
}

/** Выбранное — ответом для сервера. null — отвечать ещё нечем. */
const inputOf = (
  { kind, position }: Asked,
  { optionIds, rating, text }: Draft,
): SurveyAnswerInput | null => {
  if (kind === 'RATING') {
    return rating === null ? null : { position, rating }
  }
  const own = text?.trim() ?? ''
  // «Свой ответ» выбран, а слов нет — ждём слов, а не отправляем без них.
  if ((text !== null && own === '') || (text === null && optionIds.length === 0)) {
    return null
  }
  return {
    position,
    ...(optionIds.length === 0 ? {} : { optionIds: [...optionIds] }),
    ...(own === '' ? {} : { text: own }),
  }
}
