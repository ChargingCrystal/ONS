<script setup lang="ts">
// The two ways to save the own location: ask the browser, or type coordinates.
import type { LocationOutcome, TypedLocation } from '../composables/useLocation'

const props = defineProps<{
  // True if the own location is saved.
  hasMine: boolean
  // True while a change is on the way.
  busy: boolean
  // True while the browser is asked for the position.
  locating: boolean
  save: (typed: TypedLocation) => Promise<LocationOutcome>
  saveCurrent: () => Promise<LocationOutcome>
}>()

const { t } = useI18n()

const id = useId()
const lat = ref('')
const lon = ref('')
// Message keys, so the texts follow a language change.
const latError = ref<string>()
const lonError = ref<string>()
const failure = ref<string>()
const saved = ref(false)

const latField = useTemplateRef('latField')
const lonField = useTemplateRef('lonField')

// "Saved" is no longer true once the location is gone, for example after deleting it.
watch(() => props.hasMine, (hasMine) => {
  if (!hasMine) {
    saved.value = false
  }
})

function clearMessages() {
  latError.value = undefined
  lonError.value = undefined
  failure.value = undefined
  saved.value = false
}

async function useCurrent() {
  if (props.busy) {
    return
  }
  clearMessages()
  const outcome = await props.saveCurrent()
  failure.value = outcome.messageKey
  saved.value = outcome.ok
}

async function submit() {
  if (props.busy) {
    return
  }
  clearMessages()
  const outcome = await props.save({ lat: lat.value, lon: lon.value })
  if (outcome.ok) {
    // Coordinates do not stay on the screen.
    lat.value = ''
    lon.value = ''
    saved.value = true
    return
  }
  latError.value = outcome.latError
  lonError.value = outcome.lonError
  failure.value = outcome.messageKey
  // Focus the first field that needs attention, once it is marked as invalid.
  await nextTick()
  if (outcome.latError) {
    latField.value?.focus()
  }
  else if (outcome.lonError) {
    lonField.value?.focus()
  }
}
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
  >
    <h2
      :id="`${id}-title`"
      class="text-xl"
    >
      {{ t('location.form.title') }}
    </h2>
    <p>{{ t('location.form.rounding') }}</p>

    <p
      v-if="failure"
      role="alert"
      class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
    >
      {{ t(failure) }}
    </p>

    <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
    <button
      type="button"
      :aria-disabled="props.busy"
      class="min-h-touch rounded-md bg-accent px-4 font-strong text-on-accent aria-disabled:cursor-wait aria-disabled:faded md:self-start"
      @click="useCurrent"
    >
      {{ t('location.form.current') }}
    </button>

    <!-- Stays in the page, so that screen readers announce every change. -->
    <p
      role="status"
      class="text-muted empty:sr-only"
    >
      {{ props.locating ? t('location.form.locating') : saved ? t('location.form.saved') : '' }}
    </p>

    <!-- novalidate: the app shows its own messages, in the chosen language. -->
    <form
      class="flex flex-col gap-4 border-t border-line pt-4"
      method="post"
      novalidate
      @submit.prevent="submit"
    >
      <h3 class="text-lg">{{ t('location.form.manual') }}</h3>
      <div class="grid gap-4 md:grid-cols-2">
        <!-- A text field: it accepts a comma, and phones offer the minus sign. -->
        <FormField
          ref="latField"
          v-model="lat"
          type="text"
          autocomplete="off"
          :label="t('location.form.lat')"
          :hint="t('location.form.latHint')"
          :error="latError ? t(latError) : undefined"
        />
        <FormField
          ref="lonField"
          v-model="lon"
          type="text"
          autocomplete="off"
          :label="t('location.form.lon')"
          :hint="t('location.form.lonHint')"
          :error="lonError ? t(lonError) : undefined"
        />
      </div>
      <button
        type="submit"
        :aria-disabled="props.busy"
        class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong aria-disabled:cursor-wait aria-disabled:faded md:self-start"
      >
        {{ t('location.form.submit') }}
      </button>
    </form>
  </section>
</template>
