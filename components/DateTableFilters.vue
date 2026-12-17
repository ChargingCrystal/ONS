<script setup lang="ts">
// Search and filters above the dates table (F5).
import type { DateResponse } from '../shared/api-contract'
import type { DateCategory } from '../shared/date-categories'

const props = defineProps<{
  category: DateCategory | undefined
  status: DateResponse['status'] | undefined
  search: string
}>()

const emit = defineEmits<{
  category: [value: DateCategory | undefined]
  status: [value: DateResponse['status'] | undefined]
  search: [value: string]
}>()

const { t } = useI18n()

const id = useId()

const { text, submit } = useSearchInput(() => props.search, term => emit('search', term))

// An option cannot hold "undefined", so "all" is the empty text.
const selectedStatus = computed({
  get: () => props.status ?? '',
  set: (value: DateResponse['status'] | '') => emit('status', value || undefined),
})
</script>

<template>
  <!-- Enter searches at once; otherwise the search follows the typing. -->
  <form
    role="search"
    class="grid items-end gap-4 md:grid-cols-3"
    @submit.prevent="submit"
  >
    <div class="flex flex-col gap-1">
      <label
        :for="`${id}-search`"
        class="text-sm font-strong"
      >{{ t('dates.search.label') }}</label>
      <!-- 160 is the longest search the API accepts. -->
      <input
        :id="`${id}-search`"
        v-model="text"
        type="search"
        maxlength="160"
        autocomplete="off"
        class="min-h-touch w-full rounded-md border border-field bg-surface px-3 text-base text-ink"
      >
    </div>

    <DateCategoryFilter
      :model-value="props.category"
      @update:model-value="emit('category', $event)"
    />

    <div class="flex flex-col gap-1">
      <label
        :for="`${id}-status`"
        class="text-sm font-strong"
      >{{ t('dates.statusFilter.label') }}</label>
      <select
        :id="`${id}-status`"
        v-model="selectedStatus"
        class="min-h-touch w-full rounded-md border border-field bg-surface px-3 text-base text-ink"
      >
        <option value="">{{ t('dates.statusFilter.all') }}</option>
        <option value="planned">{{ t('dates.card.status.planned') }}</option>
        <option value="done">{{ t('dates.card.status.done') }}</option>
      </select>
    </div>
  </form>
</template>
