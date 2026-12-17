<script setup lang="ts">
// The dates as a table (F4, F5). A click on a column heading sorts it.
import type { DateResponse } from '../shared/api-contract'
import type { DateSort, SortColumn } from '../composables/datesTableRules'
import type { DateOutcome } from '../composables/useDates'

const props = defineProps<{
  dates: DateResponse[]
  isPending: (id: string) => boolean
  toggle: (date: DateResponse) => Promise<DateOutcome>
  remove: (date: DateResponse) => Promise<DateOutcome>
}>()

// The page keeps it, so that it survives a search without results.
const sort = defineModel<DateSort>('sort', { required: true })

const { t, localeProperties } = useI18n()

const columns = computed<{ key: SortColumn, label: string }[]>(() => [
  { key: 'title', label: t('dates.form.name') },
  { key: 'category', label: t('dates.form.category') },
  { key: 'meeting_at', label: t('dates.card.time') },
  { key: 'status', label: t('dates.table.status') },
])

const rows = computed(() => sortDates(props.dates, sort.value, {
  now: Date.now(),
  locale: localeProperties.value.language!,
  categoryLabel: category => t(`dates.category.${category}`),
  statusLabel: status => t(`dates.card.status.${status}`),
}))

// The double arrow shows that a column can be sorted.
function arrow(column: SortColumn) {
  if (sort.value.column !== column) {
    return '↕'
  }
  return sort.value.direction === 'ascending' ? '▲' : '▼'
}
</script>

<template>
  <!-- The box is a wrapper, because a table does not round its own corners. -->
  <div class="rounded-lg border border-line bg-surface">
    <table class="w-full text-sm">
      <!-- The heading above the table names it for everybody who sees the page. -->
      <caption class="sr-only">{{ t('dates.list') }}</caption>
      <thead>
        <tr>
          <th
            v-for="column in columns"
            :key="column.key"
            scope="col"
            :aria-sort="sort.column === column.key ? sort.direction : undefined"
            class="px-3 text-left"
          >
            <button
              type="button"
              class="inline-flex min-h-touch items-center gap-1 font-strong hover:underline"
              @click="sort = nextSort(sort, column.key)"
            >
              {{ column.label }}
              <!-- aria-sort on the heading says the same to screen readers. -->
              <span
                aria-hidden="true"
                :class="sort.column === column.key ? 'text-accent' : 'text-muted'"
              >{{ arrow(column.key) }}</span>
            </button>
          </th>
          <th
            scope="col"
            class="px-3 text-left font-strong"
          >
            {{ t('dates.table.actions') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <DateTableRow
          v-for="date in rows"
          :key="date.id"
          :date="date"
          :pending="props.isPending(date.id)"
          :toggle="props.toggle"
          :remove="props.remove"
        />
      </tbody>
    </table>
  </div>
</template>
