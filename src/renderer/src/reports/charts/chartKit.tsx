import { useEffect, useState } from 'react'
import { formatMoney } from '@shared/money'
import { Button, Card, useCurrency } from '../../components/ui'

/** Series colours that stay apart in light and in grey: the first is the accent. */
export const SERIES = ['#1d4ed8', '#0f766e', '#b45309', '#7c3aed', '#be123c', '#475569']
const GRID = '#e2e8f0'
const AXIS_TEXT = '#475569'

/** A round number just above the largest value, so bars never touch the top. */
export function niceMax(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((s) => value <= s * power) ?? 10
  return step * power
}

/** The value range a chart draws: from zero (or the nicest value under the lowest) to a nice top. */
export function domainOf(values: readonly number[]): { lo: number; hi: number } {
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  return { lo: min < 0 ? -niceMax(-min) : 0, hi: max > 0 ? niceMax(max) : min < 0 ? 0 : 1 }
}

/** Short axis labels: 12.5k, 1.2M. */
export function shortNumber(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${+(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}

/** How a chart writes a value: money in the store's currency, or a plain count. */
export type ValueKind = 'money' | 'count'

export function useValueFormat(kind: ValueKind): {
  full: (value: number) => string
  short: (value: number) => string
} {
  const currency = useCurrency()
  return kind === 'money'
    ? {
        full: (v) => formatMoney(v, currency),
        short: (v) => shortNumber(v / 10 ** currency.minorUnits)
      }
    : { full: (v) => String(v), short: (v) => shortNumber(v) }
}

// --- Tooltip ------------------------------------------------------------------

interface Tip {
  x: number
  y: number
  content: React.ReactNode
}

export interface TipApi {
  /** The width of the box in pixels (640 until it is measured), so charts can keep their text size. */
  width: number
  show: (event: { clientX: number; clientY: number }, content: React.ReactNode) => void
  hide: () => void
}

/** A box with a tooltip that follows the pointer over whatever it holds. */
export function TooltipArea({
  className,
  onLeave,
  children
}: {
  className?: string
  onLeave?: () => void
  children: (tip: TipApi) => React.ReactNode
}): React.JSX.Element {
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [width, setWidth] = useState(640)
  useEffect(() => {
    if (!box || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => {
      const w = Math.round(box.getBoundingClientRect().width)
      if (w > 0) setWidth(w)
    })
    watch.observe(box)
    return () => watch.disconnect()
  }, [box])
  const api: TipApi = {
    width,
    show: (event, content) => {
      if (!box) return
      const rect = box.getBoundingClientRect()
      setTip({ x: event.clientX - rect.left, y: event.clientY - rect.top, content })
    },
    hide: () => setTip(null)
  }
  return (
    <div
      ref={setBox}
      className={`relative ${className ?? ''}`}
      onMouseLeave={() => {
        setTip(null)
        onLeave?.()
      }}
    >
      {children(api)}
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 max-w-64 -translate-x-1/2 -translate-y-full rounded-md bg-fg px-2.5 py-1.5 text-xs text-fg-inverse shadow-lg"
          style={{ left: tip.x, top: tip.y - 10 }}
        >
          {tip.content}
        </div>
      )}
    </div>
  )
}

// --- Controls -------------------------------------------------------------------

/** A row of buttons where one is chosen. Used to switch what a chart shows. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (value: T) => void
}): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(([id, text]) => (
        <Button
          key={id}
          size="sm"
          aria-pressed={value === id}
          variant={value === id ? 'primary' : 'secondary'}
          onClick={() => onChange(id)}
        >
          {text}
        </Button>
      ))}
    </div>
  )
}

/** "Up 12% on the previous period", in words and colour. `higherIsBetter` false for costs. */
export function Delta({
  current,
  previous,
  higherIsBetter = true
}: {
  current: number
  previous: number | null | undefined
  higherIsBetter?: boolean
}): React.JSX.Element | null {
  if (previous === null || previous === undefined) return null
  if (previous === 0 && current === 0) {
    return <span className="text-sm text-fg-subtle">No change on the previous period</span>
  }
  if (previous === 0) {
    return <span className="text-sm text-fg-subtle">Nothing in the previous period</span>
  }
  const change = ((current - previous) / Math.abs(previous)) * 100
  if (Math.abs(change) < 0.05) {
    return <span className="text-sm text-fg-subtle">No change on the previous period</span>
  }
  const up = change > 0
  const good = up === higherIsBetter
  return (
    <span className={`text-sm font-medium ${good ? 'text-success' : 'text-danger'}`}>
      <span aria-hidden>{up ? '▲' : '▼'}</span> {up ? 'Up' : 'Down'} {Math.abs(change).toFixed(1)}%
      <span className="font-normal text-fg-subtle"> on the previous period</span>
    </span>
  )
}

// --- Charts -----------------------------------------------------------------------

export interface LineSeries {
  name: string
  color?: string
  dashed?: boolean
  values: ReadonlyArray<number | null>
}

const H = 240
const LEFT = 46
const TOP = 10
const BOTTOM = 26

/**
 * Bars or lines over an ordered list of labels (days, hours). Hover shows every series at that point;
 * click (or Enter) on a point calls `onSelect` with its index.
 */
interface TimeChartProps {
  labels: readonly string[]
  /** A fuller label for the tooltip than the axis shows. */
  tooltipLabels?: readonly string[]
  series: readonly LineSeries[]
  kind: ValueKind
  mode: 'bars' | 'line'
  /** What a screen reader hears for the whole chart. */
  summary: string
  onSelect?: ((index: number) => void) | undefined
  /** An index to draw in a stronger colour, such as the busiest hour. */
  highlight?: number | null | undefined
}

function TimeChartBody({
  labels,
  tooltipLabels,
  series,
  kind,
  mode,
  summary,
  onSelect,
  highlight,
  tip,
  hover,
  setHover
}: {
  labels: readonly string[]
  /** A fuller label for the tooltip than the axis shows. */
  tooltipLabels?: readonly string[]
  series: readonly LineSeries[]
  kind: ValueKind
  mode: 'bars' | 'line'
  /** What a screen reader hears for the whole chart. */
  summary: string
  onSelect?: ((index: number) => void) | undefined
  /** An index to draw in a stronger colour, such as the busiest hour. */
  highlight?: number | null | undefined
  tip: TipApi
  hover: number | null
  setHover: (index: number | null) => void
}): React.JSX.Element {
  const fmt = useValueFormat(kind)
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const { lo, hi } = domainOf(all)
  const W = tip.width
  const plotW = W - LEFT
  const plotH = H - TOP - BOTTOM
  const y = (v: number): number => TOP + plotH - ((v - lo) / (hi - lo || 1)) * plotH
  const slot = plotW / Math.max(labels.length, 1)
  const cx = (i: number): number => LEFT + slot * i + slot / 2
  const labelEvery = Math.max(1, Math.ceil(labels.length / 8))
  const ticks = [lo, lo + (hi - lo) / 2, hi]
  const primary = series[0]
  const compareMode = series.length > 1

  const path = (s: LineSeries): string => {
    let d = ''
    let pen = false
    s.values.forEach((v, i) => {
      if (v === null) {
        pen = false
        return
      }
      d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)} ${y(v).toFixed(1)} `
      pen = true
    })
    return d.trim()
  }

  const describe = (i: number): React.ReactNode => (
    <div>
      <div className="font-medium">{tooltipLabels?.[i] ?? labels[i]}</div>
      {series.map((s) => (
        <div key={s.name} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block size-2 rounded-sm"
            style={{ background: s.color ?? SERIES[0] }}
          />
          {compareMode ? `${s.name}: ` : ''}
          {s.values[i] === null || s.values[i] === undefined
            ? '–'
            : fmt.full(s.values[i] as number)}
        </div>
      ))}
    </div>
  )

  return (
    <svg
      role={onSelect ? 'group' : 'img'}
      aria-label={summary}
      viewBox={`0 0 ${tip.width} ${H}`}
      width={tip.width}
      height={H}
      className="block"
    >
      {ticks.map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={W} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
          <text x={LEFT - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
            {fmt.short(t)}
          </text>
        </g>
      ))}
      {mode === 'bars' && primary
        ? primary.values.map((v, i) => {
            if (v === null) return null
            const barW = Math.max(2, Math.min(28, slot * (compareMode ? 0.55 : 0.7)))
            const top = y(Math.max(v, 0))
            const base = y(0)
            return (
              <rect
                key={labels[i]}
                x={cx(i) - barW / 2}
                y={top}
                width={barW}
                height={Math.max(0, Math.abs(base - y(v)))}
                rx={2}
                fill={highlight === i ? '#1e3a8a' : (primary.color ?? SERIES[0])}
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
            )
          })
        : series.map((s, k) => (
            <g key={s.name}>
              <path
                d={path(s)}
                fill="none"
                stroke={s.color ?? SERIES[k % SERIES.length]}
                strokeWidth={2.25}
                strokeDasharray={s.dashed ? '5 4' : undefined}
                strokeLinejoin="round"
              />
              {!s.dashed &&
                s.values.map((v, i) =>
                  v === null || (labels.length > 45 && hover !== i) ? null : (
                    <circle
                      key={labels[i]}
                      cx={cx(i)}
                      cy={y(v)}
                      r={hover === i ? 5 : 3}
                      fill={s.color ?? SERIES[k % SERIES.length]}
                    />
                  )
                )}
            </g>
          ))}
      {mode === 'bars' &&
        series
          .slice(1)
          .map((s, k) => (
            <path
              key={s.name}
              d={path(s)}
              fill="none"
              stroke={s.color ?? SERIES[(k + 1) % SERIES.length]}
              strokeWidth={2}
              strokeDasharray="5 4"
            />
          ))}
      {hover !== null && (
        <line
          x1={cx(hover)}
          x2={cx(hover)}
          y1={TOP}
          y2={TOP + plotH}
          stroke="#94a3b8"
          strokeDasharray="3 3"
        />
      )}
      {labels.map((label, i) =>
        i % labelEvery === 0 ? (
          <text key={label} x={cx(i)} y={H - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>
            {label}
          </text>
        ) : null
      )}
      {/* One wide target per point, so hovering is easy even on thin bars. */}
      {labels.map((label, i) => (
        <rect
          key={`hit-${label}`}
          x={LEFT + slot * i}
          y={TOP}
          width={slot}
          height={plotH}
          fill="transparent"
          className={onSelect ? 'cursor-pointer' : undefined}
          role={onSelect ? 'button' : undefined}
          tabIndex={onSelect ? 0 : undefined}
          aria-label={onSelect ? `${tooltipLabels?.[i] ?? label}: show this day` : undefined}
          onMouseMove={(event) => {
            setHover(i)
            tip.show(event, describe(i))
          }}
          onFocus={() => setHover(i)}
          onBlur={() => setHover(null)}
          onClick={() => onSelect?.(i)}
          onKeyDown={(event) => {
            if (onSelect && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              onSelect(i)
            }
          }}
        />
      ))}
    </svg>
  )
}

export function TimeChart(props: TimeChartProps): React.JSX.Element {
  const [hover, setHover] = useState<number | null>(null)
  return (
    <TooltipArea onLeave={() => setHover(null)}>
      {(tip) => <TimeChartBody {...props} tip={tip} hover={hover} setHover={setHover} />}
    </TooltipArea>
  )
}

export interface Slice {
  key: string | number
  label: string
  value: number
}

/** A ring with a legend that carries the numbers. Hover a row or a slice to see it alone. */
export function Donut({
  slices,
  kind = 'money',
  summary,
  onSelect
}: {
  slices: readonly Slice[]
  kind?: ValueKind
  summary: string
  onSelect?: ((slice: Slice) => void) | undefined
}): React.JSX.Element | null {
  const fmt = useValueFormat(kind)
  const [hover, setHover] = useState<string | number | null>(null)
  const parts = slices.filter((s) => s.value > 0)
  const total = parts.reduce((sum, s) => sum + s.value, 0)
  if (total === 0) return null
  const radius = 54
  const circumference = 2 * Math.PI * radius
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((sum, p) => sum + (p.value / total) * circumference, 0)
  )
  const percent = (v: number): string => `${Math.round((v / total) * 100)}%`
  return (
    <TooltipArea className="flex flex-wrap items-center gap-6" onLeave={() => setHover(null)}>
      {(tip) => (
        <>
          <svg role="img" aria-label={summary} viewBox="0 0 140 140" className="size-36 shrink-0">
            <g transform="rotate(-90 70 70)">
              {parts.map((p, i) => {
                const length = (p.value / total) * circumference
                return (
                  <circle
                    key={p.key}
                    cx={70}
                    cy={70}
                    r={radius}
                    fill="none"
                    stroke={SERIES[i % SERIES.length]}
                    strokeWidth={hover === p.key ? 26 : 22}
                    strokeDasharray={`${length} ${circumference - length}`}
                    strokeDashoffset={-(starts[i] ?? 0)}
                    opacity={hover === null || hover === p.key ? 1 : 0.4}
                    className={onSelect ? 'cursor-pointer' : undefined}
                    onMouseMove={(event) => {
                      setHover(p.key)
                      tip.show(event, `${p.label}: ${fmt.full(p.value)} (${percent(p.value)})`)
                    }}
                    onMouseLeave={() => (setHover(null), tip.hide())}
                    onClick={() => onSelect?.(p)}
                  />
                )
              })}
            </g>
          </svg>
          <ul className="min-w-0 flex-1 space-y-1 text-sm">
            {parts.map((p, i) => (
              <li
                key={p.key}
                className={`flex items-center justify-between gap-3 rounded px-1 ${hover === p.key ? 'bg-surface-muted' : ''}`}
                onMouseEnter={() => setHover(p.key)}
                onMouseLeave={() => setHover(null)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-3 shrink-0 rounded-sm"
                    style={{ background: SERIES[i % SERIES.length] }}
                  />
                  <span className="truncate">{p.label}</span>
                </span>
                <span className="tabular shrink-0">
                  {fmt.full(p.value)} <span className="text-fg-subtle">({percent(p.value)})</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </TooltipArea>
  )
}

export interface BarRow {
  key: string | number
  label: string
  value: number
  /** Written after the value, such as "12 bills". */
  note?: string
}

/** Horizontal bars with the value written on each. Rows can be clicked. */
export function HBars({
  rows,
  kind = 'money',
  label,
  onSelect
}: {
  rows: readonly BarRow[]
  kind?: ValueKind
  label: string
  onSelect?: ((row: BarRow) => void) | undefined
}): React.JSX.Element {
  const fmt = useValueFormat(kind)
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul aria-label={label} className="space-y-2.5">
      {rows.map((row) => {
        const content = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{row.label}</span>
              <span className="tabular shrink-0 font-medium">
                {fmt.full(row.value)}
                {row.note && <span className="font-normal text-fg-subtle"> · {row.note}</span>}
              </span>
            </div>
            <div className="mt-1 h-2.5 rounded-full bg-surface-muted" aria-hidden>
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(row.value > 0 ? 2 : 0, (row.value / max) * 100)}%`,
                  background: SERIES[0]
                }}
              />
            </div>
          </>
        )
        return (
          <li key={row.key}>
            {onSelect ? (
              <button
                type="button"
                className="block w-full rounded px-1 py-0.5 text-left hover:bg-surface-muted"
                onClick={() => onSelect(row)}
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** A titled card for a chart, with an optional one-line note and controls above it. */
export function ChartCard({
  title,
  note,
  controls,
  className,
  children
}: {
  title: string
  note?: string | undefined
  controls?: React.ReactNode
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Card title={title} {...(className ? { className } : {})}>
      {(note || controls) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {note && <p className="text-sm text-fg-subtle">{note}</p>}
          {controls}
        </div>
      )}
      {children}
    </Card>
  )
}
