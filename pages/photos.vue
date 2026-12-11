<script setup lang="ts">
// The shared photos (F3): add one from a file or the camera, look at them, delete them.
const { t } = useI18n()
const {
  status,
  photos,
  hasMore,
  loadingMore,
  loadError,
  moreError,
  notice,
  load,
  loadMore,
  refresh,
  update,
  showNewPhoto,
  imageFailed,
  imageLoaded,
  isBroken,
  reload,
  remove,
  isDeleting,
} = usePhotos()
const { completed } = usePhotoUpload()

// The addresses of the images expire after five minutes, so they are renewed on return.
useRefreshOnReturn(refresh)
// A live signal keeps the addresses of the photos that are shown, so their images do not load again.
useLiveRefresh({ 'photos.changed': update })

useHead({ title: () => t('pages.photos.title') })

onMounted(() => load())

// An upload can also finish while this page is open again after leaving it.
watch(completed, () => showNewPhoto())

const id = useId()
const pageHeading = useTemplateRef<HTMLHeadingElement>('pageHeading')
const galleryHeading = useTemplateRef<HTMLHeadingElement>('galleryHeading')

// When a photo or a whole screen disappears, the element that had the focus may go
// with it. The focus then moves to the nearest heading instead of getting lost.
async function keepFocus() {
  await nextTick()
  const focused = document.activeElement
  if (!focused || focused === document.body || !focused.isConnected) {
    const heading = galleryHeading.value ?? pageHeading.value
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

// Counts the photos deleted here. The upload area then drops its "added" message.
const deletions = ref(0)

// After deleting, the focus always goes to the gallery. Some browsers do not focus a
// button that is clicked, so this cannot depend on where the focus was before.
async function removeAndKeepFocus(photo: Parameters<typeof remove>[0]) {
  const outcome = await remove(photo)
  if (outcome.ok) {
    deletions.value += 1
    await keepFocus()
  }
  return outcome
}

// A photo also disappears when somebody else deleted it, for example during a refresh.
// This runs before the page is updated. Without any focus there is nothing to rescue.
watch(() => photos.value.map(photo => photo.name), (names, previous) => {
  const hasFocus = document.activeElement !== document.body
  if (hasFocus && previous.some(name => !names.includes(name))) {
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
      {{ t('pages.photos.title') }}
    </h1>
    <!-- Stays in the page, so that screen readers announce every change. -->
    <p
      role="status"
      class="mt-2 text-muted empty:sr-only"
    >
      {{ status === 'loading' ? t('photos.loading') : '' }}
    </p>

    <!-- For somebody without a space or without a partner. -->
    <SpaceHint />

    <div
      v-if="status === 'ready' || status === 'failed'"
      class="mt-4 flex flex-col gap-8"
    >
      <PhotoUploader :deletions="deletions" />

      <div
        v-if="status === 'failed' && loadError"
        class="flex max-w-form flex-col gap-4"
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
          {{ t('photos.retry') }}
        </button>
      </div>

      <section
        v-else
        :aria-labelledby="`${id}-gallery`"
        class="flex flex-col gap-4"
      >
        <h2
          :id="`${id}-gallery`"
          ref="galleryHeading"
          tabindex="-1"
          class="text-xl"
        >
          {{ t('photos.list') }}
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
          v-if="photos.length === 0 && !hasMore"
          class="text-muted"
        >
          {{ t('photos.empty') }}
        </p>
        <!-- Two columns on phones, four from the "md" breakpoint on. -->
        <ul
          v-else
          class="grid grid-cols-2 gap-3 md:grid-cols-4"
        >
          <li
            v-for="photo in photos"
            :key="photo.name"
            class="min-w-0"
          >
            <PhotoTile
              :photo="photo"
              :broken="isBroken(photo.name)"
              :deleting="isDeleting(photo.name)"
              :remove="removeAndKeepFocus"
              @loaded="imageLoaded"
              @failed="imageFailed"
              @reload="reload"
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
          {{ t('photos.more') }}
        </button>
      </section>
    </div>
  </section>
</template>
