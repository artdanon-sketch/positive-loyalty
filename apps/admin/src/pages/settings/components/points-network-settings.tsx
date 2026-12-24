import { useState } from 'react'
import type { ReactElement } from 'react'
import type { PointsNetworkState } from '@positive/contracts'

import { useAuth } from '../../../shared/auth/auth-context'
import { formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import {
  useDisablePointsNetwork,
  useEnablePointsNetwork,
  usePointsNetwork,
  usePointsNetworkReport,
} from '../points-network-hooks'

/**
 * «Баллы: каждое заведение отдельно / единая сеть». docs/02, раздел 5.21.
 *
 * Владелец 18.12.2026: «если внутри одного аккаунта несколько заведений, можно было бы либо
 * разделять, что каждое заведение отдельно, либо это будет как единая целая система».
 * Решения 23.12: правила общие (из этого заведения), подарок новичку один на сеть, балансы
 * складываются, при выключении баланс уходит туда, где гость был последним.
 *
 * Оба действия — с подтверждением, где сказано, что именно произойдёт: включение меняет
 * правила соседних заведений, выключение двигает баллы гостей.
 */
export function PointsNetworkSection(): ReactElement {
  const t = useT()
  const state = usePointsNetwork()
  const tenantId = useAuth().session?.subject.tenantId ?? null

  return (
    <section className="panel" aria-labelledby="points-network-title">
      <h2 className="panel__title" id="points-network-title">
        {t('pointsNetwork.title')}
      </h2>
      <p className="field__hint">{t('pointsNetwork.hint')}</p>

      {state.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : state.isError ? (
        <div role="alert">
          <p className="state__hint state__hint--error">{state.error.message}</p>
          <button
            className="button"
            type="button"
            onClick={() => {
              void state.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : state.data.enabled ? (
        <EnabledNetwork state={state.data} />
      ) : (
        <SeparateVenues state={state.data} tenantId={tenantId} />
      )}
    </section>
  )
}

function SeparateVenues({
  state,
  tenantId,
}: {
  state: PointsNetworkState
  tenantId: string | null
}): ReactElement {
  const t = useT()
  const enable = useEnablePointsNetwork()
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(state.venues.map((venue) => venue.tenantId)),
  )
  const [confirming, setConfirming] = useState(false)

  if (!state.canManage) {
    return <p className="state__hint">{t('pointsNetwork.ownerOnly')}</p>
  }

  if (state.venues.length < 2) {
    return <p className="state__hint">{t('pointsNetwork.oneVenue')}</p>
  }

  const chosen = state.venues.filter((venue) => picked.has(venue.tenantId))

  return (
    <div>
      <p className="state__hint">{t('pointsNetwork.separate')}</p>
      <fieldset className="field">
        <legend className="field__label">{t('pointsNetwork.pick')}</legend>
        {state.venues.map((venue) => (
          <label key={venue.tenantId} className="toggle">
            <input
              type="checkbox"
              checked={picked.has(venue.tenantId)}
              // Своё заведение в сети всегда: правила берутся из него.
              disabled={venue.tenantId === tenantId || enable.isPending}
              onChange={(event) => {
                const next = new Set(picked)
                if (event.target.checked) {
                  next.add(venue.tenantId)
                } else {
                  next.delete(venue.tenantId)
                }
                setPicked(next)
                setConfirming(false)
              }}
            />
            <span>{venue.brandName}</span>
          </label>
        ))}
      </fieldset>

      {confirming ? (
        <div className="confirm" role="alertdialog" aria-labelledby="points-network-confirm">
          <p className="confirm__text" id="points-network-confirm">
            {t('pointsNetwork.confirmOn').replace(
              '{venues}',
              chosen.map((venue) => venue.brandName).join(', '),
            )}
          </p>
          <div className="save-bar">
            <button
              className="button"
              type="button"
              disabled={enable.isPending}
              onClick={() => {
                setConfirming(false)
              }}
            >
              {t('pointsNetwork.cancel')}
            </button>
            <button
              className="button button--primary"
              type="button"
              disabled={enable.isPending}
              onClick={() => {
                enable.mutate(chosen.map((venue) => venue.tenantId))
              }}
            >
              {enable.isPending ? t('common.saving') : t('pointsNetwork.turnOn')}
            </button>
          </div>
        </div>
      ) : (
        <div className="save-bar">
          <button
            className="button button--primary"
            type="button"
            disabled={chosen.length < 2}
            onClick={() => {
              setConfirming(true)
            }}
          >
            {t('pointsNetwork.turnOn')}
          </button>
        </div>
      )}
      {enable.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {enable.error.message}
        </p>
      ) : null}
    </div>
  )
}

const isoDay = (date: Date): string => date.toISOString().slice(0, 10)

function EnabledNetwork({ state }: { state: PointsNetworkState }): ReactElement {
  const t = useT()
  const disable = useDisablePointsNetwork()
  const [confirming, setConfirming] = useState(false)
  const [period] = useState(() => {
    const to = new Date()
    return { from: isoDay(new Date(to.getTime() - 30 * 86_400_000)), to: isoDay(to) }
  })
  const report = usePointsNetworkReport(period.from, period.to, true)

  return (
    <div>
      <p className="state__hint">
        {t('pointsNetwork.on').replace(
          '{venues}',
          state.venues.map((venue) => venue.brandName).join(', '),
        )}
      </p>
      <p className="state__hint">
        {t('pointsNetwork.shared').replace('{count}', String(state.sharedGuests))}
      </p>

      <h3 className="field__label">{t('pointsNetwork.reportTitle')}</h3>
      {report.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : report.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {report.error.message}
        </p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('pointsNetwork.venue')}</th>
                <th scope="col" className="data-table__num">
                  {t('pointsNetwork.earned')}
                </th>
                <th scope="col" className="data-table__num">
                  {t('pointsNetwork.redeemed')}
                </th>
                <th scope="col" className="data-table__num">
                  {t('pointsNetwork.outstanding')}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.data.rows.map((row) => (
                <tr key={row.tenantId}>
                  <td>{row.brandName}</td>
                  <td className="data-table__num">{formatPoints(row.earned)}</td>
                  <td className="data-table__num">{formatPoints(row.redeemed)}</td>
                  <td className="data-table__num">{formatPoints(row.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="field__hint">{t('pointsNetwork.reportHint')}</p>

      {!state.canManage ? (
        <p className="state__hint">{t('pointsNetwork.ownerOnly')}</p>
      ) : confirming ? (
        <div className="confirm" role="alertdialog" aria-labelledby="points-network-off">
          <p className="confirm__text" id="points-network-off">
            {t('pointsNetwork.confirmOff')
              .replace('{guests}', String(state.split?.guests ?? 0))
              .replace('{points}', formatPoints(state.split?.points ?? 0))}
          </p>
          <div className="save-bar">
            <button
              className="button"
              type="button"
              disabled={disable.isPending}
              onClick={() => {
                setConfirming(false)
              }}
            >
              {t('pointsNetwork.cancel')}
            </button>
            <button
              className="button button--danger"
              type="button"
              disabled={disable.isPending}
              onClick={() => {
                disable.mutate()
              }}
            >
              {disable.isPending ? t('common.saving') : t('pointsNetwork.turnOff')}
            </button>
          </div>
        </div>
      ) : (
        <div className="save-bar">
          <button
            className="button"
            type="button"
            onClick={() => {
              setConfirming(true)
            }}
          >
            {t('pointsNetwork.turnOff')}
          </button>
        </div>
      )}
      {disable.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {disable.error.message}
        </p>
      ) : null}
    </div>
  )
}
