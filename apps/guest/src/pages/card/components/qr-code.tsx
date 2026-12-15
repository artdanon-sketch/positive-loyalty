import { QRCodeSVG } from 'qrcode.react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { FINDER, cellsFromPath, inFinder } from './qr-cells'

/**
 * QR-код для показа на кассе — точками, как печать, а не решёткой.
 *
 * ЧТО ВНУТРИ — ШЕСТЬ ЦИФР КОДА КАРТЫ, А НЕ ТОКЕН. Владелец 16.12.2026: «в UDS
 * красивый кюар и не так много точек, а в нашем намного больше». Токен — JWT
 * в ~180 знаков, это QR версии 10 (57×57). Шесть цифр — версия 1 (21×21): точек
 * впятеро меньше, и камера ловит код с дальнего края стойки. Касса POSitive
 * читает шесть цифр кодом карты (`parseGuestRef` → `+482173` → `cardCodeFromPhone`),
 * касса бэк-офиса — `code=` (`useFindGuest`). Токен остаётся запасным: цифры
 * не пришли — показываем его, плотнее, но рабочим.
 *
 * РИСУНОК СВОЙ, МАТРИЦА — БИБЛИОТЕКИ. Кодирование (Рид — Соломон, маски) делает
 * `qrcode.react`; мы читаем его невидимый SVG и перерисовываем модули кружками,
 * а три угловых «глаза» — скруглёнными квадратами. Глаза сплошные: по ним камера
 * находит код, их форму сканеры прощают, а пропуски — нет.
 *
 * Цвета — токены `--qr-ink` / `--qr-paper`, а не тема: сканеру нужен контраст,
 * тёмная тема дала бы серый на сером. Белая подложка — «тихая зона».
 *
 * Уровень коррекции: для шести цифр — H (30%): версия та же 21×21, а код
 * читается с бликом и пальцем на углу. Для длинного токена — M, как раньше:
 * H раздул бы его ещё на две версии.
 */

export function QrCode({ value, label }: { value: string; label: string }): ReactElement {
  const source = useRef<HTMLDivElement>(null)
  const [cells, setCells] = useState<boolean[][] | null>(null)
  const short = /^\d{1,17}$/.test(value)

  useLayoutEffect(() => {
    const svg = source.current?.querySelector('svg')
    const paths = svg?.querySelectorAll('path')
    const ink = paths?.[paths.length - 1]?.getAttribute('d')
    const size = Number(svg?.getAttribute('viewBox')?.split(' ')[2])
    setCells(ink === undefined || ink === null || !(size > 0) ? null : cellsFromPath(ink, size))
  }, [value])

  return (
    <div className="qr">
      {/* Источник матрицы: не показывается и не читается вслух. */}
      <div ref={source} hidden aria-hidden="true">
        <QRCodeSVG value={value} level={short ? 'H' : 'M'} marginSize={0} />
      </div>
      {cells === null ? null : <QrDots cells={cells} label={label} />}
    </div>
  )
}

function QrDots({ cells, label }: { cells: boolean[][]; label: string }): ReactElement {
  const size = cells.length
  const margin = 2
  const eyes = [
    [0, 0],
    [size - FINDER, 0],
    [0, size - FINDER],
  ] as const

  return (
    <svg
      className="qr__svg"
      viewBox={`${String(-margin)} ${String(-margin)} ${String(size + margin * 2)} ${String(size + margin * 2)}`}
      role="img"
      aria-label={label}
      data-modules={size}
    >
      <rect
        x={-margin}
        y={-margin}
        width={size + margin * 2}
        height={size + margin * 2}
        fill="var(--qr-paper)"
      />
      {cells.flatMap((row, y) =>
        row.map((dark, x) =>
          dark && !inFinder(x, y, size) ? (
            <circle key={`${String(x)}-${String(y)}`} cx={x + 0.5} cy={y + 0.5} r={0.44} />
          ) : null,
        ),
      )}
      {eyes.map(([x, y]) => (
        <g key={`${String(x)}-${String(y)}`}>
          <rect
            x={x + 0.5}
            y={y + 0.5}
            width={6}
            height={6}
            rx={1.8}
            fill="none"
            stroke="var(--qr-ink)"
            strokeWidth={1}
          />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.9} />
        </g>
      ))}
    </svg>
  )
}
