<script setup lang="ts">
// Both locations (F6): save the own one, see both on a map, and read the distance and the midpoint.
const { t } = useI18n()
const {
  status,
  loadError,
  busy,
  locating,
  hasMine,
  hasPartners,
  myPlace,
  partnerPlace,
  distanceKm,
  midpoint,
  load,
  refresh,
  save,
  saveCurrentPosition,
  remove,
} = useLocation()

// Shows the partner's changes to somebody who comes back to the tab, and as soon as they happen.
useRefreshOnReturn(refresh)
useLiveRefresh({ 'locations.changed': refresh })

useHead({ title: () => t('pages.map.title') })

onMounted(() => load())

const id = useId()
const pageHeading = useTemplateRef<HTMLHeadingElement>('pageHeading')

// When a whole screen disappears, the element that had the focus goes with it.
// The focus then moves to the heading instead of getting lost.
async function keepFocus() {
  await nextTick()
  const focused = document.activeElement
  if (!focused || focused === document.body || !focused.isConnected) {
    pageHeading.value?.focus()
  }
}

watch(status, (_status, previous) => {
  // Nothing to rescue when the first load ends.
  if (previous !== 'loading') {
    keepFocus()
  }
})

// "Try again" disappears as soon as it is pressed.
async function retry() {
  await load()
  await keepFocus()
}
</script>

<template>
  <section>
    <!-- tabindex="-1" lets the script above move the focus here. -->
    <h1
      ref="pageHeading"
      tabindex="-1"
      class="text-2xl"
    >
      {{ t('pages.map.title') }}
    </h1>
    <!-- Stays in the page, so that screen readers announce every change. -->
    <p
      role="status"
      class="mt-2 text-muted empty:sr-only"
    >
      {{ status === 'loading' ? t('location.loading') : '' }}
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
        {{ t('location.retry') }}
      </button>
    </div>

    <div
      v-else-if="status === 'ready'"
      class="mt-4 flex flex-col gap-4"
    >
      <!-- Nothing to show before the first place is saved, and Leaflet is not loaded then. -->
      <LocationMap
        v-if="myPlace || partnerPlace"
        :mine="myPlace"
        :partner="partnerPlace"
        :midpoint="midpoint"
      />

      <LocationSummary
        :has-mine="hasMine"
        :has-partners="hasPartners"
        :distance-km="distanceKm"
        :midpoint="midpoint"
        :busy="busy"
        :remove="remove"
      />

      <!-- Directly above the form: read it before sharing anything. -->
      <section
        :aria-labelledby="`${id}-privacy`"
        class="flex flex-col gap-2 rounded-md border border-field bg-surface p-4"
      >
        <h2
          :id="`${id}-privacy`"
          class="text-lg"
        >
          {{ t('location.privacy.title') }}
        </h2>
        <p>{{ t('location.privacy.visibility') }}</p>
        <p>{{ t('location.privacy.map') }}</p>
      </section>

      <LocationForm
        :has-mine="hasMine"
        :busy="busy"
        :locating="locating"
        :save="save"
        :save-current="saveCurrentPosition"
      />
    </div>
  </section>
</template>
