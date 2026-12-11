<script setup lang="ts">
// On the dashboard, location and photos pages: points to the space page as long as there
// is no partner. It shows nothing while loading, after a failed load, and to a pair.
// The pages load the space themselves (in their composables), so nothing is requested here.
const { t } = useI18n()
const { state, deletionPending } = useSpace()

const textKey = computed(() => {
  // For both members, because the API tells both about it.
  if (deletionPending.value) {
    return 'space.hint.deleting'
  }
  if (state.value.status === 'none') {
    return 'space.hint.none'
  }
  if (state.value.status === 'waiting') {
    return 'space.hint.waiting'
  }
  return undefined
})
</script>

<template>
  <aside
    v-if="textKey"
    class="mt-4 flex max-w-form flex-col gap-2 rounded-md border border-field bg-surface p-4"
  >
    <p>{{ t(textKey) }}</p>
    <NuxtLinkLocale
      to="/space"
      class="inline-flex min-h-touch items-center font-strong text-accent underline"
    >
      {{ t('space.hint.link') }}
    </NuxtLinkLocale>
  </aside>
</template>
