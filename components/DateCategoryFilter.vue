<script setup lang="ts">
// Chooses which category the list shows. Undefined means all of them.
// "#shared" is Nuxt's alias. A relative path to a value in shared/ breaks the server build.
import { DATE_CATEGORIES, type DateCategory } from '#shared/date-categories'

const category = defineModel<DateCategory | undefined>({ required: true })

const { t } = useI18n()

const id = useId()

// An option cannot hold "undefined", so "all" is the empty text.
const selected = computed({
  get: () => category.value ?? '',
  set: (value: DateCategory | '') => {
    category.value = value || undefined
  },
})
</script>

<template>
  <div class="flex max-w-form flex-col gap-1">
    <label
      :for="id"
      class="text-sm font-strong"
    >{{ t('dates.filter.label') }}</label>
    <select
      :id="id"
      v-model="selected"
      class="min-h-touch w-full rounded-md border border-field bg-surface px-3 text-base text-ink"
    >
      <option value="">{{ t('dates.filter.all') }}</option>
      <option
        v-for="key in DATE_CATEGORIES"
        :key="key"
        :value="key"
      >
        {{ t(`dates.category.${key}`) }}
      </option>
    </select>
  </div>
</template>
