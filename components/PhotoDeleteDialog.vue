<script setup lang="ts">
// Asks before a photo is deleted. It opens as soon as it appears in the page.
import type { Photo, PhotoOutcome } from '../composables/usePhotos'

const props = defineProps<{
  photo: Photo
  // The upload time as text.
  date: string
  // True while the request is on the way.
  deleting: boolean
  remove: (photo: Photo) => Promise<PhotoOutcome>
}>()

// Closed without deleting. After a deletion the whole tile disappears instead.
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()

const id = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const failure = ref<string>()

// A modal dialog keeps the focus inside and closes with Escape.
onMounted(() => dialog.value?.showModal())

function close() {
  dialog.value?.close()
}

async function confirm() {
  if (props.deleting) {
    return
  }
  failure.value = undefined
  const outcome = await props.remove(props.photo)
  failure.value = outcome.messageKey
}
</script>

<template>
  <!--
    "m-auto" centres the dialog again, because Tailwind removes the default margin.
    The dialog itself is invisible; its padding keeps the box away from the screen edges.
  -->
  <dialog
    ref="dialog"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="`${id}-text`"
    class="m-auto bg-transparent p-4"
    @close="emit('close')"
  >
    <div class="max-w-form rounded-lg border border-field bg-surface p-4 text-ink">
      <h2
        :id="`${id}-title`"
        class="text-xl"
      >
        {{ t('photos.delete.title') }}
      </h2>
      <p
        :id="`${id}-text`"
        class="mt-3"
      >
        {{ t('photos.delete.text', { date: props.date }) }}
      </p>
      <p
        v-if="failure"
        role="alert"
        class="mt-3 rounded-md border-2 border-danger bg-surface p-3 text-danger"
      >
        {{ t(failure) }}
      </p>
      <div class="mt-4 flex flex-wrap justify-end gap-2">
        <!-- First and focused: the harmless choice. -->
        <button
          type="button"
          autofocus
          class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong"
          @click="close"
        >
          {{ t('photos.delete.cancel') }}
        </button>
        <button
          type="button"
          :aria-disabled="props.deleting"
          class="min-h-touch rounded-md border-2 border-danger bg-surface px-4 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded"
          @click="confirm"
        >
          {{ t('photos.delete.confirm') }}
        </button>
      </div>
    </div>
  </dialog>
</template>
