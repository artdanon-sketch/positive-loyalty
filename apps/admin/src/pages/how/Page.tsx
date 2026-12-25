import type { ProgramSettings } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { fill } from '../../shared/format/fill'
import { formatMoney, formatPercent, formatPoints } from '../../shared/format/format'
import { useT } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { BackButton } from '../guests/components/back-button'
import { QueryState } from '../guests/components/query-state'
import { usePosMe } from '../pos/hooks'
import { useProgramSettings } from '../settings/hooks'

/** Чек примера: 1 000 ฿ в сатангах. */
const RECEIPT = 100_000

/**
 * «Как это работает» — `/how` (26.12.2026). На примере чека и по ставкам ЭТОГО заведения:
 * проценты в отрыве от денег ничего не объясняют.
 *
 * Формулы те же, что у кассы и у примера в настройках программы (earn-example.tsx):
 * округление вниз до сатанга, потолок списания — доля чека.
 */
export function HowPage(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const program = useProgramSettings()

  return (
    <section className="page page--form">
      <BackButton
        label={t('nav.overview')}
        onBack={() => {
          void navigate('/')
        }}
      />
      {program.data === undefined ? <QueryState query={program} /> : <How program={program.data} />}
    </section>
  )
}

const ROLES: ReadonlyArray<readonly [TranslationKey, TranslationKey]> = [
  ['how.guest', 'how.guest.text'],
  ['how.cashier', 'how.cashier.text'],
  ['how.you', 'how.you.text'],
]

function How({ program }: { program: ProgramSettings }): ReactElement {
  const t = useT()
  const venue = usePosMe().data?.venue ?? t('app.brand')
  const { baseEarnRate, baseRedeemRate } = program
  const isDiscount = program.mode === 'DISCOUNT'

  const reward = Math.floor((RECEIPT * baseEarnRate) / 100)
  const spent = isDiscount ? 0 : Math.min(reward, Math.floor((RECEIPT * baseRedeemRate) / 100))

  const bill: ReadonlyArray<readonly [string, string, 'in' | 'out' | null]> = isDiscount
    ? [
        [t('how.bill.first'), formatMoney(RECEIPT), null],
        [t('how.bill.discount'), `−${formatMoney(reward)}`, 'out'],
        [t('how.bill.paid'), formatMoney(RECEIPT - reward), null],
      ]
    : [
        [t('how.bill.first'), formatMoney(RECEIPT), null],
        [t('how.bill.earned'), `+${formatPoints(reward)}`, 'in'],
        [
          fill(t('how.bill.again'), { amount: formatMoney(RECEIPT) }),
          `−${formatPoints(spent)}`,
          'out',
        ],
        [t('how.bill.second'), formatMoney(RECEIPT - spent), null],
      ]

  return (
    <>
      <header className="page__head">
        <h1 className="page__title">{t('how.title')}</h1>
        <p className="page__subtitle">
          {fill(t(isDiscount ? 'how.subtitle.discount' : 'how.subtitle'), {
            venue,
            earn: formatPercent(baseEarnRate),
            redeem: formatPercent(baseRedeemRate),
          })}
        </p>
      </header>

      <dl className="bill">
        {bill.map(([label, value, tone]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={tone === null ? undefined : `bill__${tone}`}>{value}</dd>
          </div>
        ))}
      </dl>

      <dl className="roles">
        {ROLES.map(([title, text]) => (
          <div key={title}>
            <dt>{t(title)}</dt>
            <dd>{t(text)}</dd>
          </div>
        ))}
        <div>
          <dt>{t('how.price')}</dt>
          <dd>
            {fill(t(isDiscount ? 'how.price.discount' : 'how.price.text'), {
              cost: formatMoney(isDiscount ? reward : spent),
              receipt: formatMoney(RECEIPT),
              total: formatMoney(RECEIPT * 2),
            })}
          </dd>
        </div>
      </dl>

      <Link className="button" to="/settings?section=program">
        {t('how.change')}
      </Link>
    </>
  )
}
