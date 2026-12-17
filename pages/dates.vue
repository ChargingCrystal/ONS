<script setup lang="ts">
// The shared date list (F4, F5): add dates, mark them as done and delete them.
// Phones show cards; from tablet width on it is a table with search and sorting.
const { t } = useI18n()
const table = useMediaQuery(TABLE_QUERY)
const sort = ref(DEFAULT_SORT)
const {
  status,
  dates,
  hasMore,
  loadingMore,
  loadError,
  moreError,
  notice,
  category,
  statusFilter,
  search,
  filtersActive,
  filtering,
  filterError,
  load,
  filterBy,
  filterByStatus,
  searchFor,
  resetFilters,
  loadMore,
  create,
  toggle,
  remove,
  isPending,
  refresh,
} = useDates({ table })

// How many dates the table found. Without any date and filter the empty text says enough.
const hitCount = computed(() => {
  const settled = !filtering.value && !filterError.value
  const worthSaying = dates.value.length > 0 || filtersActive.value
  return table.value && settled && worthSaying ? t('dates.table.hits', dates.value.length) : ''
})

// Shows the partner's changes to somebody who comes back to the tab, and as soon as they happen.
useRefreshOnReturn(refresh)
useLiveRefresh({ 'dates.changed': refresh })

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

async function retryFilter() {
  await filterBy(category.value)
  await keepFocus()
}

// The reset button disappears with the empty result.
async function resetAndKeepFocus() {
  await resetFilters()
  await keepFocus()
}

// After deleting, the focus always goes to the list. Some browsers do not focus a
// button that is clicked, so this cannot depend on where the focus was before.
async function removeAndKeepFocus(date: Parameters<typeof remove>[0]) {
  const outcome = await remove(date)
  if (outcome.ok) {
    await keepFocus()
  }
  return outcome
}

// A date also disappears when somebody else deleted it, for example during a refresh.
// This runs before the page is updated. Without any focus there is nothing to rescue,
// and moving it would make the page jump for somebody who is only scrolling.
watch(() => dates.value.map(date => date.id), (ids, previous) => {
  const hasFocus = document.activeElement !== document.body
  if (hasFocus && previous.some(id => !ids.includes(id))) {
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
        <DateTableFilters
          v-if="table"
          :category="category"
          :status="statusFilter"
          :search="search"
          @category="filterBy"
          @status="filterByStatus"
          @search="searchFor"
        />
        <DateCategoryFilter
          v-else
          :model-value="category"
          @update:model-value="filterBy"
        />
        <!-- Stays in the page, so that screen readers announce every change. -->
        <p
          role="status"
          class="empty:sr-only"
          :class="{ 'rounded-md border border-field bg-surface p-4': notice }"
        >
          {{ filtering ? t('dates.loading') : notice ? t(notice) : '' }}
        </p>
        <p
          role="status"
          class="text-sm text-muted empty:sr-only"
        >
          {{ hitCount }}
        </p>

        <div
          v-if="filterError"
          class="flex max-w-form flex-col gap-4"
        >
          <p
            role="alert"
            class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
          >
            {{ t(filterError) }}
          </p>
          <button
            type="button"
            class="min-h-touch rounded-md bg-accent px-4 font-strong text-on-accent"
            @click="retryFilter"
          >
            {{ t('dates.retry') }}
          </button>
        </div>
        <template v-else-if="dates.length === 0 && !hasMore">
          <!-- While the next answer is on the way, nothing is claimed. -->
          <template v-if="!filtering">
            <div
              v-if="table && filtersActive"
              class="flex flex-col items-start gap-3"
            >
              <p class="text-muted">{{ t('dates.table.noHits') }}</p>
              <button
                type="button"
                class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong"
                @click="resetAndKeepFocus"
              >
                {{ t('dates.table.reset') }}
              </button>
            </div>
            <p
              v-else
              class="text-muted"
            >
              {{ category ? t('dates.emptyFiltered') : t('dates.empty') }}
            </p>
          </template>
        </template>
        <DateTable
          v-else-if="table"
          v-model:sort="sort"
          :dates="dates"
          :is-pending="isPending"
          :toggle="toggle"
          :remove="removeAndKeepFocus"
        />
        <ul
          v-else
          class="flex flex-col gap-4"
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
              :remove="removeAndKeepFocus"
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
          v-if="hasMore && !filtering"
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
