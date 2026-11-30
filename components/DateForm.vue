<script setup lang="ts">
// The form that adds a date: title, category and an optional meeting time.
import type { DateOutcome, NewDate } from '../composables/useDates'
// "#shared" is Nuxt's alias. A relative path to a value in shared/ breaks the server build.
import { DATE_CATEGORIES, type DateCategory } from '#shared/date-categories'

const props = defineProps<{
  // Saves the date and says what went wrong, if anything did.
  create: (input: NewDate) => Promise<DateOutcome>
}>()

const { t } = useI18n()

const id = useId()
const title = ref('')
const category = ref<DateCategory>('other')
const meetingTime = ref('')
// Message keys, so the texts follow a language change.
const titleError = ref<string>()
const timeError = ref<string>()
const failure = ref<string>()
// Message key after a date was saved.
const added = ref<string>()
const pending = ref(false)

const titleField = useTemplateRef('titleField')
const timeField = useTemplateRef('timeField')

async function submit() {
  if (pending.value) {
    return
  }
  pending.value = true
  titleError.value = undefined
  timeError.value = undefined
  failure.value = undefined
  added.value = undefined

  // A half-filled date and time input has an empty value, which would drop the time
  // unnoticed. Passing "incomplete" instead lets the check reject it.
  const outcome = await props.create({
    title: title.value,
    category: category.value,
    meetingTime: timeField.value?.isIncomplete() ? 'incomplete' : meetingTime.value,
  })
  pending.value = false

  if (outcome.ok) {
    title.value = ''
    category.value = 'other'
    meetingTime.value = ''
    added.value = outcome.hidden ? 'dates.form.addedHidden' : 'dates.form.added'
    return
  }
  titleError.value = outcome.titleError
  timeError.value = outcome.timeError
  failure.value = outcome.messageKey
  // Focus the first field that needs attention, once it is marked as invalid.
  await nextTick()
  if (outcome.titleError) {
    titleField.value?.focus()
  }
  else if (outcome.timeError) {
    timeField.value?.focus()
  }
}
</script>

<template>
  <!-- novalidate: the app shows its own messages, in the chosen language. -->
  <form
    :aria-labelledby="`${id}-heading`"
    class="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
    method="post"
    novalidate
    @submit.prevent="submit"
  >
    <h2
      :id="`${id}-heading`"
      class="text-xl"
    >
      {{ t('dates.form.title') }}
    </h2>

    <p
      v-if="failure"
      role="alert"
      class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
    >
      {{ t(failure) }}
    </p>

    <div class="grid gap-4 md:grid-cols-3">
      <FormField
        ref="titleField"
        v-model="title"
        type="text"
        autocomplete="off"
        :label="t('dates.form.name')"
        :error="titleError ? t(titleError, { max: DATE_TITLE_MAX }) : undefined"
      />
      <div class="flex flex-col gap-1">
        <label
          :for="`${id}-category`"
          class="text-sm font-strong"
        >{{ t('dates.form.category') }}</label>
        <select
          :id="`${id}-category`"
          v-model="category"
          class="min-h-touch w-full rounded-md border border-field bg-surface px-3 text-base text-ink"
        >
          <option
            v-for="key in DATE_CATEGORIES"
            :key="key"
            :value="key"
          >
            {{ t(`dates.category.${key}`) }}
          </option>
        </select>
      </div>
      <FormField
        ref="timeField"
        v-model="meetingTime"
        type="datetime-local"
        autocomplete="off"
        :label="t('dates.form.time')"
        :hint="t('dates.form.timeHint')"
        :error="timeError ? t(timeError) : undefined"
      />
    </div>

    <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
    <button
      type="submit"
      :aria-disabled="pending"
      class="min-h-touch rounded-md bg-accent px-4 font-strong text-on-accent aria-disabled:cursor-wait aria-disabled:faded md:self-start"
    >
      {{ t('dates.form.submit') }}
    </button>
    <!-- Stays in the page, so that screen readers announce the change. -->
    <p
      role="status"
      class="text-muted empty:sr-only"
    >
      {{ added ? t(added) : '' }}
    </p>
  </form>
</template>
