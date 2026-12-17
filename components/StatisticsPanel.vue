<script setup lang="ts">
// The statistics (F8): new dates over the last twelve months as a line chart, the days together
// per month, and the average time between meetings. The numbers come from useStatistics.
import type { DashboardResponse } from '../shared/api-contract'

const props = defineProps<{
  data: DashboardResponse
}>()

const { t, localeProperties } = useI18n()

const {
  months,
  monthly,
  cumulative,
  total,
  range,
  peak,
  meetingRows,
  meetingDays,
  averageGap,
} = useStatistics(toRef(() => props.data), () => localeProperties.value.language!)

const id = useId()

const series = computed(() => [
  { key: 'monthly', name: t('dashboard.statistics.trend.monthly'), values: monthly.value },
  { key: 'cumulative', name: t('dashboard.statistics.trend.cumulative'), values: cumulative.value },
])

const summary = computed(() => t('dashboard.statistics.trend.summary', {
  from: range.value?.from,
  to: range.value?.to,
  total: total.value,
  peak: peak.value?.label,
  count: peak.value?.total,
}))
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-4"
  >
    <h2
      :id="`${id}-title`"
      class="text-xl"
    >
      {{ t('dashboard.statistics.title') }}
    </h2>

    <!-- One column on phones, two from the "md" breakpoint on. -->
    <div class="grid items-start gap-4 md:grid-cols-2">
      <div class="min-w-0 rounded-lg border border-line bg-surface p-4">
        <LineChart
          v-if="total > 0"
          :caption="t('dashboard.statistics.trend.title')"
          :summary="summary"
          :label-heading="t('dashboard.charts.month')"
          :labels="months"
          :series="series"
        />
        <template v-else>
          <h3 class="pb-3 text-xl">{{ t('dashboard.statistics.trend.title') }}</h3>
          <p class="text-muted">{{ t('dashboard.statistics.trend.empty') }}</p>
        </template>
      </div>

      <div class="flex min-w-0 flex-col gap-4">
        <div class="rounded-lg border border-line bg-surface p-4">
          <h3 class="pb-3 text-xl">{{ t('dashboard.statistics.average.title') }}</h3>
          <p
            v-if="averageGap !== undefined"
            class="text-2xl font-strong text-accent"
          >
            {{ t('dashboard.statistics.average.value', { time: t('dashboard.statistics.average.days', averageGap) }) }}
          </p>
          <p
            v-else
            class="text-muted"
          >
            {{ t('dashboard.statistics.average.none') }}
          </p>
        </div>

        <div class="rounded-lg border border-line bg-surface p-4">
          <BarChart
            v-if="meetingDays > 0"
            :caption="t('dashboard.statistics.together.title')"
            :label-heading="t('dashboard.charts.month')"
            :value-heading="t('dashboard.statistics.together.days')"
            :rows="meetingRows"
          />
          <template v-else>
            <h3 class="pb-3 text-xl">{{ t('dashboard.statistics.together.title') }}</h3>
            <p class="text-muted">{{ t('dashboard.statistics.together.empty') }}</p>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
