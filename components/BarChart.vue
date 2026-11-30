<script setup lang="ts">
// Horizontal bars, built as a table. The names and numbers are real text, so the
// chart can be read aloud and works without colour. The bars only illustrate it.
const props = defineProps<{
  caption: string
  // Column names, announced by screen readers.
  labelHeading: string
  valueHeading: string
  rows: { key: string, label: string, value: number }[]
}>()

const bars = computed(() => {
  const largest = Math.max(0, ...props.rows.map(row => row.value))
  return props.rows.map(row => ({ ...row, width: `${barShare(row.value, largest)}%` }))
})
</script>

<template>
  <table class="w-full">
    <caption class="pb-3 text-left font-heading text-xl">{{ props.caption }}</caption>
    <thead class="sr-only">
      <tr>
        <th scope="col">{{ props.labelHeading }}</th>
        <th scope="col">{{ props.valueHeading }}</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="bar in bars"
        :key="bar.key"
      >
        <th
          scope="row"
          class="py-1 pr-3 text-left text-sm font-normal whitespace-nowrap"
        >
          {{ bar.label }}
        </th>
        <!-- w-full gives the bars all the room that the names leave. -->
        <td class="w-full py-1">
          <div class="flex items-center gap-2">
            <span
              aria-hidden="true"
              class="flex-1"
            >
              <span
                class="block h-4 rounded-sm bg-accent"
                :style="{ width: bar.width }"
              />
            </span>
            <span class="min-w-6 text-right text-sm">{{ bar.value }}</span>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</template>
