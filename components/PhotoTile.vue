<script setup lang="ts">
// One photo in the gallery, with its delete button.
import type { Photo, PhotoOutcome } from '../composables/usePhotos'

const props = defineProps<{
  photo: Photo
  // True if the image could not be loaded, also with a new address.
  broken: boolean
  // True while it is being deleted.
  deleting: boolean
  remove: (photo: Photo) => Promise<PhotoOutcome>
}>()

const emit = defineEmits<{
  loaded: [name: string]
  failed: [name: string]
  reload: [name: string]
}>()

const { t, localeProperties } = useI18n()

const deleteButton = useTemplateRef<HTMLButtonElement>('deleteButton')
const asking = ref(false)

// There is no caption in the API, so the upload time describes the photo.
const uploadTime = computed(() => formatUploadTime(props.photo.createdAt, localeProperties.value.language!))
const description = computed(() => t('photos.alt', { date: uploadTime.value }))

function askToDelete() {
  if (!props.deleting) {
    asking.value = true
  }
}

// The question was closed without deleting.
async function closeQuestion() {
  asking.value = false
  await nextTick()
  deleteButton.value?.focus()
}
</script>

<template>
  <figure class="flex h-full flex-col gap-2">
    <!--
      The tile shows a square cut-out; the link opens the whole photo. "noopener noreferrer":
      the new tab cannot reach this page and does not learn where the visit comes from.
    -->
    <a
      v-if="props.photo.url && !props.broken"
      :href="props.photo.url"
      target="_blank"
      rel="noopener noreferrer"
      :aria-label="t('photos.openFull', { date: uploadTime })"
      class="block rounded-md"
    >
      <img
        :src="props.photo.url"
        :alt="description"
        loading="lazy"
        decoding="async"
        class="aspect-square w-full rounded-md bg-surface object-cover"
        @load="emit('loaded', props.photo.name)"
        @error="emit('failed', props.photo.name)"
      >
    </a>
    <div
      v-else
      class="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-md border border-field bg-surface p-2 text-center"
    >
      <p class="text-sm">{{ t('photos.unavailable') }}</p>
      <p class="sr-only">{{ description }}</p>
      <button
        type="button"
        class="min-h-touch rounded-md border border-field bg-surface px-3 text-sm font-strong"
        @click="emit('reload', props.photo.name)"
      >
        {{ t('photos.reload') }}
      </button>
    </div>

    <!-- The label starts with the visible word and adds which photo is meant. -->
    <button
      ref="deleteButton"
      type="button"
      :aria-label="t('photos.delete.openNamed', { date: uploadTime })"
      :aria-disabled="props.deleting"
      class="min-h-touch rounded-md border-2 border-danger bg-surface px-3 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded"
      @click="askToDelete"
    >
      {{ t('photos.delete.open') }}
    </button>

    <PhotoDeleteDialog
      v-if="asking"
      :photo="props.photo"
      :date="uploadTime"
      :deleting="props.deleting"
      :remove="props.remove"
      @close="closeQuestion"
    />
  </figure>
</template>
