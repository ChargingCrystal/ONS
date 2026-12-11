<script setup lang="ts">
// Choosing a photo, and following its upload until it is in the gallery.
import type { UploadStep } from '../stores/photoUpload'

const props = defineProps<{
  // How many photos have been deleted while this page is open.
  deletions: number
}>()

const { t } = useI18n()
const { deletionPending } = useSpace()
const { step, pending, failure, selectionError, completed, leftover, select, retry, discard } = usePhotoUpload()

// The order of the steps, for "step 2 of 4".
const steps: UploadStep[] = ['preparing', 'reserving', 'uploading', 'confirming']
const accepted = 'image/jpeg,image/png,image/webp'

const id = useId()
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const chooseButton = useTemplateRef<HTMLButtonElement>('chooseButton')
const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const cameraInput = useTemplateRef<HTMLInputElement>('cameraInput')
const added = ref(false)

// While a step runs or an upload is unfinished, no other photo can be chosen.
// During a pending deletion of the space, the API refuses new uploads.
const blocked = computed(() => Boolean(step.value) || pending.value || deletionPending.value)

watch(completed, () => {
  added.value = true
})

// After a deletion, "photo added" would sound as if that photo were still there.
watch(() => props.deletions, () => {
  added.value = false
})

function open(input: HTMLInputElement | null) {
  if (!blocked.value) {
    input?.click()
  }
}

function chosen(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // Emptied, so that choosing the same file again counts as a new choice.
  input.value = ''
  if (file) {
    added.value = false
    select(file)
  }
}

// The pressed button disappears, so the focus moves first.
function tryAgain() {
  heading.value?.focus()
  retry()
}

async function throwAway() {
  discard()
  await nextTick()
  chooseButton.value?.focus()
}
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
      {{ t('photos.upload.title') }}
    </h2>
    <p class="text-sm text-muted">{{ t('photos.upload.hint') }}</p>
    <p
      v-if="deletionPending"
      class="rounded-md border border-field p-3"
    >
      {{ t('photos.upload.blocked') }}
    </p>

    <p
      v-if="selectionError"
      role="alert"
      class="rounded-md border-2 border-danger bg-surface p-4 text-danger"
    >
      {{ t(selectionError) }}
    </p>

    <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
    <div class="flex flex-wrap gap-2">
      <button
        ref="chooseButton"
        type="button"
        :aria-disabled="blocked"
        class="min-h-touch grow rounded-md bg-accent px-4 font-strong text-on-accent aria-disabled:cursor-wait aria-disabled:faded md:grow-0"
        @click="open(fileInput)"
      >
        {{ t('photos.upload.choose') }}
      </button>
      <!-- Only on touch devices. Elsewhere "capture" just opens the same file dialog. -->
      <button
        type="button"
        :aria-disabled="blocked"
        class="hidden min-h-touch grow items-center justify-center rounded-md border border-field bg-surface px-4 font-strong aria-disabled:cursor-wait aria-disabled:faded pointer-coarse:inline-flex"
        @click="open(cameraInput)"
      >
        {{ t('photos.upload.camera') }}
      </button>
    </div>
    <!-- The inputs do the work; the buttons above are what people see and focus. -->
    <input
      ref="fileInput"
      type="file"
      :accept="accepted"
      tabindex="-1"
      aria-hidden="true"
      class="sr-only"
      @change="chosen"
    >
    <input
      ref="cameraInput"
      type="file"
      :accept="accepted"
      capture="environment"
      tabindex="-1"
      aria-hidden="true"
      class="sr-only"
      @change="chosen"
    >

    <!-- Stays in the page, so that screen readers announce every step. -->
    <div
      role="status"
      class="flex flex-col gap-2 empty:sr-only"
    >
      <template v-if="step">
        <p>{{ t(`photos.upload.step.${step}`, { number: steps.indexOf(step) + 1, total: steps.length }) }}</p>
        <progress
          :aria-label="t('photos.upload.progress')"
          class="w-full accent-accent"
        />
        <p class="text-sm text-muted">{{ t('photos.upload.keepOpen') }}</p>
      </template>
      <p v-else-if="added">{{ t('photos.upload.done') }}</p>
    </div>

    <div
      v-if="failure && !step"
      class="flex flex-col gap-3 rounded-md border-2 border-danger bg-surface p-4"
    >
      <div
        role="alert"
        class="text-danger"
      >
        <p class="font-strong">{{ t('photos.upload.failed') }}</p>
        <p>{{ t(failure.messageKey) }}</p>
      </div>
      <!-- What stays behind if the upload is thrown away. -->
      <p v-if="leftover !== 'nothing'">{{ t(`photos.upload.leftover.${leftover}`) }}</p>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="min-h-touch grow rounded-md bg-accent px-4 font-strong text-on-accent md:grow-0"
          @click="tryAgain"
        >
          {{ t('photos.upload.retry') }}
        </button>
        <button
          type="button"
          class="min-h-touch grow rounded-md border border-field bg-surface px-4 font-strong md:grow-0"
          @click="throwAway"
        >
          {{ t('photos.upload.discard') }}
        </button>
      </div>
    </div>
  </section>
</template>
