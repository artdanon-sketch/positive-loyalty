import type { CommitResult, PosGuest, PreviewResult } from '@positive/contracts'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { ApiError } from '../../../shared/api/http'
import { bahtToMinor } from '../../../shared/format/baht-input'
import { fill } from '../../../shared/format/fill'
import { formatBaht, formatPoints } from '../../../shared/format/format'
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value'
import { useT } from '../../../shared/i18n'
import {
  generateReceiptId,
  useCommit,
  usePosConfig,
  usePosSaleKinds,
  usePreview,
  useSalePreview,
} from '../hooks'
import { isNetworkFailure } from '../offline-queue'
import type { OfflineQueueState } from '../use-offline-queue'
import { useWide } from '../use-wide'
import { GiftList } from './gift-list'
import { GuestCard } from './guest-card'
import { Keypad } from './keypad'
import { OfferLines } from './offer-lines'
import { Problem } from './problem'

/** Кассир ещё набирает сумму — считать рано: каждый расчёт остаётся строкой в базе. */
const TYPING_MS = 350

/** Отказы, после которых надо пересчитать и показать кассиру новые числа. */
const STALE: ReadonlySet<string> = new Set(['BALANCE_CHANGED', 'PREVIEW_EXPIRED'])

/**
 * Шаг 2: гость, сумма и кнопки — одним экраном. docs/03, раздел 10.
 *
 * Раньше сумма и подтверждение были двумя экранами, а оплата баллами — третьим
 * действием. Теперь сервер считает, пока кассир смотрит на цифры, и обе кнопки уже
 * подписаны: сколько начислим и сколько взять с гостя.
 *
 * СЧИТАЕТ ПО-ПРЕЖНЕМУ СЕРВЕР. «Списать N» показывает его же потолок, а перед
 * проведением просит отдельный расчёт со списанием: разошлось с кнопкой — чек не
 * проводится, кассир видит новые числа.
 */
export function SaleStep({
  guest,
  queue,
  onPoints,
  onDone,
  onQueued,
  onBack,
}: {
  guest: PosGuest
  queue: OfflineQueueState
  onPoints: (balance: number) => void
  onDone: (result: CommitResult) => void
  onQueued: (receiptId: string) => void
  onBack: () => void
}): ReactElement {
  const t = useT()
  const wide = useWide()
  const config = usePosConfig()
  const saleKinds = usePosSaleKinds()
  const commit = useCommit()
  const withPoints = usePreview()

  const [amount, setAmount] = useState('')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [saleKindId, setSaleKindId] = useState('')
  /** Гость хочет списать не всё: сколько — в батах, как набрали. `null` — всё, что можно. */
  const [part, setPart] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ title: string; text: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /**
   * Ключ идемпотентности чека. Один на сумму и номер: повтор после обрыва связи уходит
   * с тем же ключом, и сервер вернёт первый ответ вместо второго начисления.
   */
  const attempt = useRef<{ sale: string; receiptId: string } | null>(null)

  // Фокус сам: гость найден, следующее действие всегда одно — ввести сумму.
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const rules = config.data
  const posCounts = rules?.posCounts === true
  const needsReceipt = rules?.requireReceiptNumber === true
  const cap = rules?.maxManualAmount ?? null
  const minor = bahtToMinor(amount)
  const number = receiptNumber.trim()
  const overCap = cap !== null && minor !== null && minor > cap
  const receiptMissing = needsReceipt && number === ''

  const sale =
    posCounts || minor === null || overCap || receiptMissing
      ? null
      : {
          membershipId: guest.membershipId,
          amount: minor,
          ...(number === '' ? {} : { receiptNumber: number }),
        }
  const saleKey = sale === null ? '' : `${sale.amount}|${number}`
  const settledKey = useDebouncedValue(saleKey, TYPING_MS)
  const calculation = useSalePreview(
    sale !== null && settledKey === saleKey ? sale : null,
    guest.points,
  )
  const preview = sale !== null && settledKey === saleKey ? calculation.data : undefined
  const offline = calculation.isError && isNetworkFailure(calculation.error)

  const points = preview?.balanceAtPreview ?? guest.points
  const maxRedeem = preview?.maxRedeemable ?? 0
  const partMinor = part === null ? maxRedeem : bahtToMinor(part)
  const redeem = partMinor === null || partMinor > maxRedeem ? null : partMinor
  const busy = commit.isPending || withPoints.isPending

  const edit = (apply: () => void): void => {
    apply()
    setProblem(null)
  }

  const receiptIdOf = (): string => {
    if (attempt.current?.sale !== saleKey) {
      attempt.current = {
        sale: saleKey,
        receiptId: number === '' ? generateReceiptId() : number,
      }
    }
    return attempt.current.receiptId
  }

  /** Связи нет: чек принимаем и досылаем. `calculated` — кассир видел расчёт и дал скидку. */
  const toQueue = (redeemed: number, calculated: boolean): void => {
    if (sale === null) {
      return
    }
    const receiptId = receiptIdOf()
    const accepted = queue.queueSale({
      receiptId,
      target: { kind: 'MEMBERSHIP', membershipId: guest.membershipId },
      amount: sale.amount,
      // Вид продажи не кладём нарочно: пока чек ждёт, владелец может выключить этот вид,
      // и чек застрял бы навсегда. Баллы важнее партнёрской награды за вид.
      ...(calculated ? { discountGiven: true as const } : {}),
      // Баллы гость уже отдал вместо денег — повтор обязан их списать.
      ...(redeemed > 0 ? { redeemRequested: redeemed } : {}),
      ...(number === '' ? {} : { receiptNumber: number }),
    })
    if (accepted) {
      onQueued(receiptId)
    } else {
      setProblem({ title: t('pos.problem.title'), text: t('pos.queue.failed') })
    }
  }

  const recount = (): void => {
    setProblem({ title: t('pos.problem.recounted'), text: t('pos.problem.recountedHint') })
    void calculation.refetch()
  }

  const submit = async (points_: number): Promise<void> => {
    if (sale === null || preview === undefined || busy) {
      return
    }
    setProblem(null)

    let final: PreviewResult = preview
    if (points_ > 0) {
      try {
        final = await withPoints.mutateAsync({ ...sale, redeemRequested: points_ })
      } catch (error) {
        setProblem({
          title: t('pos.problem.title'),
          // В очередь со списанием не кладём: денег ещё не взяли, а баллы без
          // сервера не проверить.
          text: isNetworkFailure(error) ? t('pos.points.offline') : (error as Error).message,
        })
        return
      }
      if (final.redeem !== points_) {
        recount()
        return
      }
    }

    try {
      onDone(
        await commit.mutateAsync({
          previewId: final.previewId,
          receiptId: receiptIdOf(),
          ...(saleKindId === '' ? {} : { saleKindId }),
        }),
      )
    } catch (error) {
      if (isNetworkFailure(error)) {
        // Самый опасный случай: чек мог дойти, а ответ потеряться. Повтор уйдёт с тем
        // же ключом — второго начисления не будет.
        toQueue(points_, true)
      } else if (error instanceof ApiError && STALE.has(error.code)) {
        recount()
      } else {
        setProblem({ title: t('pos.problem.title'), text: (error as Error).message })
      }
    }
  }

  // Справочник ведут не все заведения: где его нет, нет и вопроса.
  const kinds = saleKinds.data ?? []

  return (
    <div className="till-grid">
      <div className="till-grid__side">
        <button className="till-back" type="button" onClick={onBack}>
          ← {t('pos.sale.other')}
        </button>
        <GuestCard guest={guest} points={points} tags={rules?.tags ?? []} />
        {/* На телефоне подарки — под кнопками чека: сумму вводят чаще. */}
        {wide || posCounts ? (
          <GiftList membershipId={guest.membershipId} points={points} onSpent={onPoints} />
        ) : null}
      </div>

      {posCounts ? (
        <div className="till-grid__main">
          <Problem tone="calm" title={t('pos.posCounts.title')}>
            {t('pos.posCounts.hint')}
          </Problem>
        </div>
      ) : (
        <form
          className="till-grid__main"
          onSubmit={(event) => {
            // Enter сумму не проводит: кнопок две, и выбрать за кассира нельзя.
            event.preventDefault()
          }}
        >
          <label className="till-sum">
            <span>{t('pos.amount.label')}</span>
            <input
              className="till-sum__input"
              ref={inputRef}
              type="text"
              inputMode={wide ? 'none' : 'decimal'}
              autoComplete="off"
              placeholder="0"
              value={amount}
              onChange={(event) => {
                edit(() => {
                  setAmount(event.target.value)
                })
              }}
            />
          </label>

          {needsReceipt ? (
            <label className="field">
              <span className="field__label">{t('pos.receipt.required')}</span>
              <input
                className="field__input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                required
                maxLength={64}
                value={receiptNumber}
                onChange={(event) => {
                  edit(() => {
                    setReceiptNumber(event.target.value)
                  })
                }}
              />
            </label>
          ) : null}

          {wide ? (
            <Keypad
              value={amount}
              extra="."
              onChange={(next) => {
                edit(() => {
                  setAmount(next)
                })
              }}
            />
          ) : null}

          {kinds.length === 0 || preview === undefined ? null : (
            <label className="field">
              <span className="field__label">{t('pos.saleKind.label')}</span>
              <select
                className="field__input"
                value={saleKindId}
                onChange={(event) => {
                  setSaleKindId(event.target.value)
                }}
              >
                {/* Пустой пункт первым: подставить вид за кассира значило бы записать догадку. */}
                <option value="">{t('pos.saleKind.none')}</option>
                {kinds.map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {overCap ? (
            <Problem>
              {t('pos.amount.overCap')} {formatBaht(cap)}
            </Problem>
          ) : null}
          {problem === null ? null : <Problem title={problem.title}>{problem.text}</Problem>}
          {calculation.isError && !offline ? (
            <Problem title={t('pos.problem.title')}>{calculation.error.message}</Problem>
          ) : null}

          {offline && sale !== null ? (
            <>
              <Problem title={t('pos.problem.offline')}>{t('pos.problem.offlineHint')}</Problem>
              <button
                className="till-action till-action--dark till-action--center"
                type="button"
                onClick={() => {
                  toQueue(0, false)
                }}
              >
                {t('pos.offline.accept')}
              </button>
            </>
          ) : preview === undefined ? (
            <button
              className="till-action till-action--dark till-action--center"
              type="button"
              disabled
            >
              {minor !== null && receiptMissing
                ? t('pos.sale.needReceipt')
                : sale !== null && !calculation.isError
                  ? t('pos.sale.counting')
                  : t('pos.sale.enter')}
            </button>
          ) : (
            <>
              <button
                className="till-action till-action--earn"
                type="button"
                disabled={busy}
                onClick={() => void submit(0)}
              >
                <span>
                  {t(
                    guest.isControlGroup
                      ? 'pos.sale.noPoints'
                      : preview.discount > 0
                        ? 'pos.sale.discount'
                        : 'pos.sale.earn',
                  )}
                  <small>
                    {fill(t('pos.sale.pays'), { amount: formatBaht(preview.amountToPay) })}
                  </small>
                </span>
                <b>
                  {guest.isControlGroup
                    ? ''
                    : preview.discount > 0
                      ? `−${formatBaht(preview.discount)}`
                      : `+${formatPoints(preview.pointsToEarn)}`}
                </b>
              </button>

              {maxRedeem > 0 ? (
                <>
                  <button
                    className="till-action till-action--dark"
                    type="button"
                    disabled={busy || redeem === null}
                    onClick={() => void submit(redeem ?? 0)}
                  >
                    <span>
                      {t('pos.sale.redeem')}
                      <small>
                        {redeem === null
                          ? fill(t('pos.sale.redeemMax'), { points: formatPoints(maxRedeem) })
                          : fill(t('pos.sale.pays'), {
                              amount: formatBaht(preview.amountToPay - redeem),
                            })}
                      </small>
                    </span>
                    <b>{redeem === null ? '—' : `−${formatPoints(redeem)}`}</b>
                  </button>
                  {part === null ? (
                    <button
                      className="link-button till-part"
                      type="button"
                      onClick={() => {
                        setPart('')
                      }}
                    >
                      {t('pos.sale.part')}
                    </button>
                  ) : (
                    <label className="field">
                      <span className="field__label">
                        {fill(t('pos.sale.partLabel'), { points: formatPoints(maxRedeem) })}
                      </span>
                      <input
                        className="field__input"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        autoFocus
                        value={part}
                        onChange={(event) => {
                          setPart(event.target.value)
                        }}
                      />
                    </label>
                  )}
                </>
              ) : null}

              <SaleDetails guest={guest} preview={preview} redeemable={maxRedeem > 0} />
            </>
          )}
        </form>
      )}

      {wide || posCounts ? null : (
        <GiftList membershipId={guest.membershipId} points={points} onSpent={onPoints} />
      )}
    </div>
  )
}

/** Что ещё скажет кассир: подарок за первую покупку, акции, баланс после чека. */
function SaleDetails({
  guest,
  preview,
  redeemable,
}: {
  guest: PosGuest
  preview: PreviewResult
  /** Есть кнопка «Списать»: тогда «баланс после» зависит от выбора и его не показываем. */
  redeemable: boolean
}): ReactElement {
  const t = useT()
  // Сравнение, а не само поле: сервер до подарка в предрасчёте его не присылал.
  const welcome = preview.welcomeBonus > 0 ? preview.welcomeBonus : 0

  return (
    <>
      <dl className="till-details">
        {preview.discount > 0 && preview.pointsToEarn > 0 ? (
          <div>
            <dt>{t('pos.confirm.earn')}</dt>
            <dd>+{formatPoints(preview.pointsToEarn)}</dd>
          </div>
        ) : null}
        {welcome > 0 ? (
          <div>
            <dt>{t('pos.confirm.welcome')}</dt>
            <dd>+{formatPoints(welcome)}</dd>
          </div>
        ) : null}
        {/* «Станет на карте» — только когда списания нет: иначе число зависит от того,
            нажмёт кассир «Начислить» или «Списать», и обещало бы не тот баланс. */}
        {redeemable ? null : (
          <div>
            <dt>{t('pos.confirm.balanceAfter')}</dt>
            <dd>{formatPoints(preview.balanceAtPreview + preview.pointsToEarn + welcome)}</dd>
          </div>
        )}
      </dl>
      <OfferLines applied={preview.appliedOffers} skipped={preview.skippedOffers} />
      {guest.isControlGroup ? <Problem tone="calm">{t('pos.confirm.control')}</Problem> : null}
    </>
  )
}
