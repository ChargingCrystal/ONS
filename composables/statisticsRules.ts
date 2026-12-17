// Calculations for the statistics on the dashboard (F8). Nothing here talks to the API.

export type MonthTotal = { month: string, total: number }

export type MonthlyPoint = MonthTotal & { cumulative: number }

// The edges of the drawing area inside the chart, in chart units.
export type Plot = { left: number, right: number, top: number, bottom: number }

export type Point = { x: number, y: number }

// The monthly totals with a running total. The running total starts at zero in the first
// month of the window, so it counts the dates of these months only.
export function monthlySeries(rows: MonthTotal[]): MonthlyPoint[] {
  let cumulative = 0
  return rows.map(({ month, total }) => {
    cumulative += total
    return { month, total, cumulative }
  })
}

// The month with the most new dates. With a tie the first one wins, so the answer does not
// change between visits. Without any date there is no busiest month.
export function peakMonth(rows: MonthTotal[]): MonthTotal | undefined {
  let peak: MonthTotal | undefined
  for (const row of rows) {
    if (row.total > 0 && (!peak || row.total > peak.total)) {
      peak = row
    }
  }
  return peak && { month: peak.month, total: peak.total }
}

// The API sends a fraction such as 18.5. People think in whole days.
export function roundedGapDays(average: number | null) {
  return average === null ? undefined : Math.round(average)
}

// "2026-11" as a short month name for an axis. The API counts months in UTC, so the name is
// made in UTC as well; otherwise a device west of London would show the month before.
export function monthName(month: string, locale: string) {
  const format = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
  return format.format(new Date(`${month}-01T00:00:00Z`))
}

// The numbers on the value axis: whole numbers from 0, in steps of 1, 2, 5, 10, 20, 50 and so on,
// with at most four steps. The last tick is not smaller than the largest value.
const MAX_STEPS = 4

export function niceTicks(largest: number) {
  if (largest <= 0) {
    return [0, 1]
  }
  const roughStep = largest / MAX_STEPS
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const step = Math.max(1, [1, 2, 5, 10].map(factor => factor * magnitude).find(size => size >= roughStep)!)
  const ticks: number[] = []
  for (let tick = 0; tick - step < largest; tick += step) {
    ticks.push(tick)
  }
  return ticks
}

// The points whose month gets a name on the axis: every second one, counted back from the
// newest, so that the names are large enough to read on a phone. The table has all of them.
export function axisLabelIndexes(count: number) {
  const indexes: number[] = []
  for (let index = count - 1; index >= 0; index -= 2) {
    indexes.unshift(index)
  }
  return indexes
}

function oneDecimal(value: number) {
  return Math.round(value * 10) / 10
}

// Where the values of one line are drawn: evenly from the left to the right edge, and from the
// bottom edge (0) up to the top edge ("axisMax"). A single value sits in the middle.
export function plotPoints(values: number[], axisMax: number, plot: Plot): Point[] {
  const width = plot.right - plot.left
  const height = plot.bottom - plot.top
  return values.map((value, index) => {
    const across = values.length > 1 ? index / (values.length - 1) : 0.5
    const up = axisMax > 0 ? value / axisMax : 0
    return {
      x: oneDecimal(plot.left + across * width),
      y: oneDecimal(plot.bottom - up * height),
    }
  })
}

// The "d" attribute of an SVG path through the points: "M10 120 L60 70".
export function linePath(points: Point[]) {
  return points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')
}
