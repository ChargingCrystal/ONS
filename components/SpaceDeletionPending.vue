<script setup lang="ts">
// Replaces the delete button while a deletion waits for existing photo uploads.
// Both members see it. A retry is possible from the time the API gave.
const { t, localeProperties } = useI18n()
const { retryAt, retryDeletion } = useSpace()

const id = useId()
const pending = ref(false)
const now = ref(Date.now())
let timer: ReturnType<typeof setTimeout> | undefined

const canRetry = computed(() => canRetryDeletion(retryAt.value, now.value))
const retryTime = computed(() => {
  return retryAt.value ? formatRetryTime(retryAt.value, localeProperties.value.language!) : undefined
})

// Looks at the clock again when the time of the next try has come, and at least once a minute.
const LONGEST_WAIT_MS = 60 * 1000

function watchClock() {
  clearTimeout(timer)
  now.value = Date.now()
  if (retryAt.value && !canRetry.value) {
    const wait = Date.parse(retryAt.value) - now.value
    timer = setTimeout(watchClock, Math.min(wait, LONGEST_WAIT_MS))
  }
}

// A repeated 202 can bring a later time.
watch(retryAt, watchClock, { immediate: true })

onBeforeUnmount(() => clearTimeout(timer))

async function retry() {
  if (!canRetry.value || pending.value) {
    return
  }
  pending.value = true
  await retryDeletion()
  pending.value = false
}
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-3 rounded-md border-2 border-danger bg-surface p-4"
  >
    <h2
      :id="`${id}-title`"
      class="text-xl"
    >
      {{ t('space.deletion.title') }}
    </h2>
    <p>{{ t('space.deletion.explanation') }}</p>
    <p class="text-muted">
      {{ retryTime ? t('space.deletion.retryAt', { time: retryTime }) : t('space.deletion.retryNow') }}
    </p>
    <p class="text-muted">{{ t('space.deletion.blocked') }}</p>
    <div>
      <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
      <button
        type="button"
        :aria-disabled="!canRetry || pending"
        class="min-h-touch rounded-md bg-accent px-4 font-strong text-on-accent aria-disabled:cursor-not-allowed aria-disabled:faded"
        @click="retry"
      >
        {{ t('space.deletion.retry') }}
      </button>
    </div>
  </section>
</template>
