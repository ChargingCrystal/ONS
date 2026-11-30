<script setup lang="ts">
// One thing the app does, explained on the start page.
const props = defineProps<{
  title: string
  text: string
}>()
</script>

<template>
  <div class="flex h-full flex-col gap-2 rounded-lg border border-line bg-surface p-4">
    <!-- break-words and hyphens-auto: long words must fit on narrow screens. -->
    <h2 class="text-xl break-words hyphens-auto">{{ props.title }}</h2>
    <p class="text-muted">{{ props.text }}</p>
  </div>
</template>
