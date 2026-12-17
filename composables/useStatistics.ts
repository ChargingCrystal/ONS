import type { MaybeRefOrGetter, Ref } from 'vue'
import type { DashboardResponse } from '../shared/api-contract'
import { monthLabel } from './dashboardRules'
import { monthlySeries, monthName, peakMonth, roundedGapDays } from './statisticsRules'

// The statistics (F8) of one dashboard answer, ready to be shown in the chosen language.
//   const { data } = useDashboard()
//   const { months, monthly, cumulative, meetingRows, averageGap } = useStatistics(data, () => 'de-DE')
// "locale" is the language tag of the page, for example "de-DE". It is passed in, because
// useI18n() only works inside a component.
export function useStatistics(
  data: Readonly<Ref<DashboardResponse | undefined>>,
  locale: MaybeRefOrGetter<string>,
) {
  const language = () => toValue(locale)

  const series = computed(() => monthlySeries(data.value?.datesByMonth ?? []))

  // Short names for the axis, long names (with the year) for the table.
  const months = computed(() => series.value.map(({ month }) => ({
    key: month,
    axis: monthName(month, language()),
    full: monthLabel(month, language()),
  })))

  const monthly = computed(() => series.value.map(point => point.total))
  const cumulative = computed(() => series.value.map(point => point.cumulative))
  const total = computed(() => series.value.at(-1)?.cumulative ?? 0)

  const range = computed(() => {
    const first = months.value.at(0)
    const last = months.value.at(-1)
    return first && last ? { from: first.full, to: last.full } : undefined
  })

  const peak = computed(() => {
    const busiest = peakMonth(data.value?.datesByMonth ?? [])
    return busiest && { label: monthLabel(busiest.month, language()), total: busiest.total }
  })

  // The days together, as rows for a bar chart.
  const meetingRows = computed(() => (data.value?.meetingDaysByMonth ?? []).map(({ month, meetingDays }) => ({
    key: month,
    label: monthLabel(month, language()),
    value: meetingDays,
  })))

  const meetingDays = computed(() => meetingRows.value.reduce((sum, row) => sum + row.value, 0))

  // Whole days, or undefined if the API has no average yet.
  const averageGap = computed(() => {
    return data.value ? roundedGapDays(data.value.averageDaysBetweenMeetings) : undefined
  })

  return { months, monthly, cumulative, total, range, peak, meetingRows, meetingDays, averageGap }
}
