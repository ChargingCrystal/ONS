<script setup lang="ts">
// One date as a row of the table, with the same two actions as a card.
import type { DateItemProps } from '../composables/useDateActions'

const props = defineProps<DateItemProps>()

const { t } = useI18n()

const id = useId()
const toggleButton = useTemplateRef<HTMLButtonElement>('toggleButton')
const deleteButton = useTemplateRef<HTMLButtonElement>('deleteButton')
const {
  failure,
  asking,
  done,
  meetingText,
  toggleStatus,
  askToDelete,
  closeQuestion,
} = useDateActions(props, deleteButton)

// Sorted by status, the row moves after marking, and a moved element can lose the focus.
async function toggleAndKeepFocus() {
  const hadFocus = document.activeElement === toggleButton.value
  await toggleStatus()
  await nextTick()
  if (hadFocus && document.activeElement === document.body) {
    toggleButton.value?.focus()
  }
}
</script>

<template>
  <tr class="border-t border-line align-top">
    <!-- wrap-anywhere: a long title without spaces must not widen the table. -->
    <th
      :id="`${id}-title`"
      scope="row"
      class="px-3 py-3 text-left font-strong wrap-anywhere"
    >
      {{ props.date.title }}
    </th>
    <td class="px-3 py-3">{{ t(`dates.category.${props.date.category}`) }}</td>
    <td class="px-3 py-3">
      <time
        v-if="meetingText"
        :datetime="props.date.meeting_at!"
      >{{ meetingText }}</time>
      <span
        v-else
        class="text-muted"
      >{{ t('dates.card.noTime') }}</span>
    </td>
    <td
      class="px-3 py-3"
      :class="done ? 'font-strong text-accent' : 'text-muted'"
    >
      {{ t(`dates.card.status.${props.date.status}`) }}
    </td>
    <td class="px-3 py-2">
      <p
        v-if="failure"
        role="alert"
        class="mb-2 rounded-md border-2 border-danger bg-surface p-2 text-danger"
      >
        {{ t(failure) }}
      </p>
      <div class="flex flex-col gap-2">
        <!-- aria-describedby names the date, because every row has the same button texts. -->
        <button
          ref="toggleButton"
          type="button"
          :aria-disabled="props.pending"
          :aria-describedby="`${id}-title`"
          class="min-h-touch rounded-md border border-field bg-surface px-3 py-1 font-strong aria-disabled:cursor-wait aria-disabled:faded"
          @click="toggleAndKeepFocus"
        >
          {{ done ? t('dates.card.markPlanned') : t('dates.card.markDone') }}
        </button>
        <button
          ref="deleteButton"
          type="button"
          :aria-disabled="props.pending"
          :aria-describedby="`${id}-title`"
          class="min-h-touch rounded-md border-2 border-danger bg-surface px-3 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded"
          @click="askToDelete"
        >
          {{ t('dates.card.delete') }}
        </button>
      </div>

      <DateDeleteDialog
        v-if="asking"
        :date="props.date"
        :pending="props.pending"
        :remove="props.remove"
        @close="closeQuestion"
      />
    </td>
  </tr>
</template>
