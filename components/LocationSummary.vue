<script setup lang="ts">
// What is saved, how far apart both are, and the place in the middle.
import type { LocationOutcome } from '../composables/useLocation'

const props = defineProps<{
  // True if the own location is saved.
  hasMine: boolean
  // True if the other person's location is saved.
  hasPartners: boolean
  // Null until both locations are saved.
  distanceKm: number | null
  // Also null for places on opposite sides of the earth.
  midpoint: { lat: number, lon: number } | null
  // True while a change is on the way.
  busy: boolean
  remove: () => Promise<LocationOutcome>
}>()

const { t, localeProperties } = useI18n()

const id = useId()
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const deleteButton = useTemplateRef<HTMLButtonElement>('deleteButton')
const asking = ref(false)
const deleted = ref(false)

const language = computed(() => localeProperties.value.language!)

const distanceText = computed(() => {
  if (props.distanceKm === null) {
    return undefined
  }
  const km = distanceToShow(props.distanceKm)
  return km === undefined
    ? t('location.distanceUnderOne')
    : t('location.distance', { distance: new Intl.NumberFormat(language.value).format(km) })
})

// Which location is still needed before there is a distance.
const missingKey = computed(() => {
  if (props.hasMine && props.hasPartners) {
    return undefined
  }
  if (props.hasMine) {
    return 'location.missing.partner'
  }
  return props.hasPartners ? 'location.missing.yours' : 'location.missing.both'
})

function askToDelete() {
  if (!props.busy) {
    deleted.value = false
    asking.value = true
  }
}

// The question was closed without deleting.
async function closeQuestion() {
  asking.value = false
  await nextTick()
  deleteButton.value?.focus()
}

async function removeAndKeepFocus() {
  const outcome = await props.remove()
  if (outcome.ok) {
    asking.value = false
    deleted.value = true
    // The delete button is gone, so the focus moves to the heading.
    await nextTick()
    heading.value?.focus()
  }
  return outcome
}

// A new location makes the message about the deletion outdated.
watch(() => props.hasMine, (hasMine) => {
  if (hasMine) {
    deleted.value = false
  }
})
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
  >
    <h2
      :id="`${id}-title`"
      ref="heading"
      tabindex="-1"
      class="text-xl"
    >
      {{ t('location.summary') }}
    </h2>

    <template v-if="distanceText">
      <p class="text-2xl font-strong text-accent">{{ distanceText }}</p>

      <template v-if="props.midpoint">
        <h3 class="text-lg">{{ t('location.midpoint') }}</h3>
        <dl class="flex flex-wrap gap-4">
          <div class="flex gap-2">
            <dt class="text-muted">{{ t('location.latitude') }}</dt>
            <dd>{{ formatDegrees(props.midpoint.lat, language) }}</dd>
          </div>
          <div class="flex gap-2">
            <dt class="text-muted">{{ t('location.longitude') }}</dt>
            <dd>{{ formatDegrees(props.midpoint.lon, language) }}</dd>
          </div>
        </dl>
        <!-- noreferrer: OpenStreetMap does not learn from which page the visit comes. -->
        <a
          :href="openStreetMapUrl(props.midpoint)"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex min-h-touch items-center self-start font-strong text-accent underline"
        >
          {{ t('location.openMap') }}
        </a>
      </template>
      <p
        v-else
        class="text-muted"
      >
        {{ t('location.noMidpoint') }}
      </p>
    </template>

    <p>{{ props.hasMine ? t('location.saved') : t('location.notSaved') }}</p>
    <p
      v-if="missingKey"
      class="text-muted"
    >
      {{ t(missingKey) }}
    </p>

    <!-- Stays in the page, so that screen readers announce the change. -->
    <p
      role="status"
      class="text-muted empty:sr-only"
    >
      {{ deleted ? t('location.delete.done') : '' }}
    </p>

    <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
    <button
      v-if="props.hasMine"
      ref="deleteButton"
      type="button"
      :aria-disabled="props.busy"
      class="min-h-touch rounded-md border-2 border-danger bg-surface px-4 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded md:self-start"
      @click="askToDelete"
    >
      {{ t('location.delete.open') }}
    </button>

    <LocationDeleteDialog
      v-if="asking"
      :busy="props.busy"
      :remove="removeAndKeepFocus"
      @close="closeQuestion"
    />
  </section>
</template>
