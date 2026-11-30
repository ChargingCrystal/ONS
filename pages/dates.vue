<script setup lang="ts">
// The shared date list (F4): add dates, mark them as done and delete them.
const { t } = useI18n()
const {
  status,
  dates,
  hasMore,
  loadingMore,
  loadError,
  moreError,
  notice,
  load,
  loadMore,
  create,
  toggle,
  remove,
  isPending,
} = useDates()

const id = useId()
const pageHeading = useTemplateRef<HTMLHeadingElement>('pageHeading')
const listHeading = useTemplateRef<HTMLHeadingElement>('listHeading')

useHead({ title: () => t('pages.dates.title') })

onMounted(() => load())

// When a card or a whole screen disappears, the element that had the focus may go
// with it. The focus then moves to the nearest heading instead of getting lost.
async function keepFocus() {
  await nextTick()
  const focused = document.activeElement
  if (!focused || focused === document.body || !focused.isConnected) {
    const heading = listHeading.value ?? pageHeading.value
    heading?.focus()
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

watch(() => dates.value.length, (length, previous) => {
  if (length < previous) {
    keepFocus()
  }
})
</script>

<template>
  <section>
    <!-- tabindex="-1" lets the script above move the focus here. -->
    <h1
      ref="pageHeading"
      tabindex="-1"
      class="text-2xl"
    >
      {{ t('pages.dates.title') }}
    </h1>
    <!-- Stays in the page, so that screen readers announce every change. -->
    <p
      role="status"
      class="mt-2 text-muted"
    >
      {{ status === 'loading' ? t('dates.loading') : '' }}
    </p>

    <div
      v-if="status === 'noSpace'"
      class="mt-4 flex max-w-form flex-col gap-2 rounded-md border border-field bg-surface p-4"
    >
      <p>{{ t('dates.noSpace') }}</p>
      <NuxtLinkLocale
        to="/space"
        class="inline-flex min-h-touch items-center font-strong text-accent underline"
      >
        {{ t('space.hint.link') }}
      </NuxtLinkLocale>
    </div>

    <div
      v-else-if="status === 'failed' && loadError"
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
        {{ t('dates.retry') }}
      </button>
    </div>

    <div
      v-else-if="status === 'ready'"
      class="mt-4 flex flex-col gap-8"
    >
      <DateForm :create="create" />

      <section
        :aria-labelledby="`${id}-list`"
        class="flex flex-col gap-4"
      >
        <h2
          :id="`${id}-list`"
          ref="listHeading"
          tabindex="-1"
          class="text-xl"
        >
          {{ t('dates.list') }}
        </h2>
        <!-- Stays in the page, so that screen readers announce every change. -->
        <p
          role="status"
          class="empty:sr-only"
          :class="{ 'rounded-md border border-field bg-surface p-4': notice }"
        >
          {{ notice ? t(notice) : '' }}
        </p>

        <p
          v-if="dates.length === 0 && !hasMore"
          class="text-muted"
        >
          {{ t('dates.empty') }}
        </p>
        <!-- One column on phones, two from the "md" breakpoint on. -->
        <ul
          v-else
          class="grid gap-4 md:grid-cols-2"
        >
          <li
            v-for="date in dates"
            :key="date.id"
            class="min-w-0"
          >
            <DateCard
              :date="date"
              :pending="isPending(date.id)"
              :toggle="toggle"
              :remove="remove"
            />
          </li>
        </ul>

        <p
          v-if="moreError"
          role="alert"
          class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
        >
          {{ t(moreError) }}
        </p>
        <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
        <button
          v-if="hasMore"
          type="button"
          :aria-disabled="loadingMore"
          class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong aria-disabled:cursor-wait aria-disabled:faded md:self-start"
          @click="loadMore"
        >
          {{ t('dates.more') }}
        </button>
      </section>
    </div>
  </section>
</template>
