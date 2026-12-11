<script setup lang="ts">
// Deleting the whole space for both members. The question names what is lost, and the red
// button only works after the person has ticked the box.
const { t } = useI18n()
const { spaceId, deleteSpace } = useSpace()

const id = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const opener = useTemplateRef<HTMLButtonElement>('opener')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')
const pending = ref(false)
const understood = ref(false)
// The space that was on screen when the question was opened. The request names it,
// so a confirmation can never delete a space that the person did not see.
const confirmedSpace = ref<string>()

const canConfirm = computed(() => understood.value && !pending.value)

async function ask() {
  confirmedSpace.value = spaceId.value
  // Every question starts unticked, also after it was cancelled before.
  understood.value = false
  // A modal dialog keeps the focus inside and closes with Escape.
  dialog.value?.showModal()
  await nextTick()
  // The harmless choice has the focus first.
  cancelButton.value?.focus()
}

function close() {
  dialog.value?.close()
}

// Runs for every way of closing: both buttons and the Escape key.
async function returnFocus() {
  await nextTick()
  opener.value?.focus()
}

async function confirm() {
  if (!canConfirm.value || !confirmedSpace.value) {
    return
  }
  pending.value = true
  await deleteSpace(confirmedSpace.value)
  pending.value = false
  // After success this component is gone; after a failure the dialog has to close.
  close()
}
</script>

<template>
  <section class="flex flex-col gap-3 border-t border-line pt-6">
    <h2 class="text-xl">{{ t('space.delete.title') }}</h2>
    <p class="text-muted">{{ t('space.delete.explanation') }}</p>
    <div>
      <button
        ref="opener"
        type="button"
        class="min-h-touch rounded-md border-2 border-danger bg-surface px-4 font-strong text-danger"
        @click="ask"
      >
        {{ t('space.delete.open') }}
      </button>
    </div>

    <!--
      "m-auto" centres the dialog again, because Tailwind removes the default margin.
      The dialog itself is invisible; its padding keeps the box away from the screen edges.
    -->
    <dialog
      ref="dialog"
      :aria-labelledby="`${id}-title`"
      :aria-describedby="`${id}-text`"
      class="m-auto bg-transparent p-4"
      @close="returnFocus"
    >
      <div class="max-w-form rounded-lg border border-field bg-surface p-4 text-ink">
        <h2
          :id="`${id}-title`"
          class="text-xl"
        >
          {{ t('space.delete.dialogTitle') }}
        </h2>
        <p
          :id="`${id}-text`"
          class="mt-3"
        >
          {{ t('space.delete.consequences') }}
        </p>
        <div class="mt-4 flex items-start gap-3">
          <input
            :id="`${id}-understood`"
            v-model="understood"
            type="checkbox"
            class="mt-1 size-6 shrink-0 accent-danger"
          >
          <label
            :for="`${id}-understood`"
            class="min-h-touch grow"
          >
            {{ t('space.delete.understood') }}
          </label>
        </div>
        <div class="mt-4 flex flex-wrap justify-end gap-2">
          <button
            ref="cancelButton"
            type="button"
            class="min-h-touch rounded-md border border-field bg-surface px-4 font-strong"
            @click="close"
          >
            {{ t('space.delete.cancel') }}
          </button>
          <!-- aria-disabled, because a disabled button would lose the keyboard focus. -->
          <button
            type="button"
            :aria-disabled="!canConfirm"
            class="min-h-touch rounded-md bg-danger px-4 font-strong text-canvas aria-disabled:cursor-not-allowed aria-disabled:faded"
            @click="confirm"
          >
            {{ t('space.delete.confirm') }}
          </button>
        </div>
      </div>
    </dialog>
  </section>
</template>
