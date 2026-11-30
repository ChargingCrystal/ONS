<script setup lang="ts">
// One date in the list, with its two actions.
import type { DateResponse } from '../shared/api-contract'
import type { DateOutcome } from '../composables/useDates'

const props = defineProps<{
  date: DateResponse
  // True while a request for this date is on the way.
  pending: boolean
  toggle: (date: DateResponse) => Promise<DateOutcome>
  remove: (date: DateResponse) => Promise<DateOutcome>
}>()

const { t, localeProperties } = useI18n()

const id = useId()
const deleteButton = useTemplateRef<HTMLButtonElement>('deleteButton')
const failure = ref<string>()
const asking = ref(false)

const done = computed(() => props.date.status === 'done')

const meetingText = computed(() => {
  const moment = props.date.meeting_at
  return moment ? formatMeetingTime(moment, localeProperties.value.language!) : undefined
})

async function toggleStatus() {
  if (props.pending) {
    return
  }
  failure.value = undefined
  const outcome = await props.toggle(props.date)
  failure.value = outcome.messageKey
}

function askToDelete() {
  if (!props.pending) {
    failure.value = undefined
    asking.value = true
  }
}

// The question was closed without deleting.
async function closeQuestion() {
  asking.value = false
  await nextTick()
  deleteButton.value?.focus()
}
</script>

<template>
  <article class="flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <!-- break-words: a long title without spaces must not widen the page. -->
      <h3
        :id="`${id}-title`"
        class="min-w-0 text-lg break-words"
      >
        {{ props.date.title }}
      </h3>
      <!-- The text names the status; the border only supports it. -->
      <p
        class="rounded-full border px-3 py-1 text-sm"
        :class="done ? 'border-accent font-strong text-accent' : 'border-field text-muted'"
      >
        {{ t(`dates.card.status.${props.date.status}`) }}
      </p>
    </div>

    <dl class="flex flex-col gap-1">
      <div>
        <dt class="sr-only">{{ t('dates.form.category') }}</dt>
        <dd class="text-sm text-muted">{{ t(`dates.category.${props.date.category}`) }}</dd>
      </div>
      <div>
        <dt class="sr-only">{{ t('dates.card.time') }}</dt>
        <dd v-if="meetingText">
          <time :datetime="props.date.meeting_at!">{{ meetingText }}</time>
        </dd>
        <dd
          v-else
          class="text-muted"
        >
          {{ t('dates.card.noTime') }}
        </dd>
      </div>
    </dl>

    <p
      v-if="failure"
      role="alert"
      class="rounded-md border-2 border-danger bg-surface p-3 text-danger"
    >
      {{ t(failure) }}
    </p>

    <!--
      mt-auto keeps the buttons at the bottom when cards in a row differ in height.
      The grid keeps both side by side; a long text wraps inside its button.
    -->
    <div class="mt-auto grid grid-cols-[1fr_auto] gap-2">
      <!-- aria-describedby names the date, because every card has the same button texts. -->
      <button
        type="button"
        :aria-disabled="props.pending"
        :aria-describedby="`${id}-title`"
        class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong aria-disabled:cursor-wait aria-disabled:faded"
        @click="toggleStatus"
      >
        {{ done ? t('dates.card.markPlanned') : t('dates.card.markDone') }}
      </button>
      <button
        ref="deleteButton"
        type="button"
        :aria-disabled="props.pending"
        :aria-describedby="`${id}-title`"
        class="min-h-touch rounded-md border-2 border-danger bg-surface px-4 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded"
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
  </article>
</template>
