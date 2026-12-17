<script setup lang="ts">
// Start page after signing in: countdown to the next date (F7) and statistics (F8).
const { t, localeProperties } = useI18n()
const { status, data, loadError, countdown, load, refresh } = useDashboard()

// Shows the partner's changes to somebody who comes back to the tab, and as soon as they happen.
useRefreshOnReturn(refresh)
useLiveRefresh({ 'dates.changed': refresh })

useHead({ title: () => t('pages.dashboard.title') })

onMounted(() => load())

const pageHeading = useTemplateRef<HTMLHeadingElement>('pageHeading')

// "Try again" disappears as soon as it is pressed. The focus then moves to the heading.
async function retry() {
  await load()
  await nextTick()
  const focused = document.activeElement
  if (!focused || focused === document.body || !focused.isConnected) {
    pageHeading.value?.focus()
  }
}

// categoriesByMonth covers all months, so it is empty only without any date.
const hasDates = computed(() => Boolean(data.value?.categoriesByMonth.length))

const monthRows = computed(() => (data.value?.datesByMonth ?? []).map(({ month, total }) => ({
  key: month,
  label: monthLabel(month, localeProperties.value.language!),
  value: total,
})))

const categoryRows = computed(() => categoryTotals(data.value?.categoriesByMonth ?? [])
  .map(({ category, total }) => ({
    key: category,
    label: t(`dates.category.${category}`),
    value: total,
  })))
</script>

<template>
  <section>
    <!-- tabindex="-1" lets the script above move the focus here. -->
    <h1
      ref="pageHeading"
      tabindex="-1"
      class="text-2xl"
    >
      {{ t('pages.dashboard.title') }}
    </h1>
    <!-- Stays in the page, so that screen readers announce every change. -->
    <p
      role="status"
      class="mt-2 text-muted empty:sr-only"
    >
      {{ status === 'loading' ? t('dashboard.loading') : '' }}
    </p>

    <!-- For somebody without a space or without a partner. -->
    <SpaceHint />

    <div
      v-if="status === 'failed' && loadError"
      class="mt-4 flex max-w-form flex-col gap-4"
    >
      <p
        role="alert"
        class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
      >
        {{ t(loadError) }}
      </p>
      <button
        type="button"
        class="min-h-touch rounded-md bg-accent px-4 font-strong text-on-accent"
        @click="retry"
      >
        {{ t('dashboard.retry') }}
      </button>
    </div>

    <div
      v-else-if="status === 'ready' && data"
      class="mt-4 flex flex-col gap-4"
    >
      <CountdownCard
        :countdown="countdown"
        :meeting="data.nextMeeting"
      />

      <div
        v-if="!hasDates"
        class="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
      >
        <p>{{ t('dashboard.charts.empty') }}</p>
        <NuxtLinkLocale
          to="/dates"
          class="inline-flex min-h-touch items-center self-start font-strong text-accent underline"
        >
          {{ t('dashboard.charts.add') }}
        </NuxtLinkLocale>
      </div>

      <template v-else>
        <!-- One column on phones, two from the "md" breakpoint on. -->
        <div class="grid items-start gap-4 md:grid-cols-2">
          <div class="min-w-0 rounded-lg border border-line bg-surface p-4">
            <BarChart
              :caption="t('dashboard.charts.months')"
              :label-heading="t('dashboard.charts.month')"
              :value-heading="t('dashboard.charts.count')"
              :rows="monthRows"
            />
          </div>
          <div class="min-w-0 rounded-lg border border-line bg-surface p-4">
            <BarChart
              :caption="t('dashboard.charts.categories')"
              :label-heading="t('dashboard.charts.category')"
              :value-heading="t('dashboard.charts.count')"
              :rows="categoryRows"
            />
          </div>
        </div>

        <StatisticsPanel :data="data" />
      </template>
    </div>
  </section>
</template>
