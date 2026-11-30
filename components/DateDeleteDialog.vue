<script setup lang="ts">
// Asks before a date is deleted. It opens as soon as it appears in the page.
import type { DateResponse } from '../shared/api-contract'
import type { DateOutcome } from '../composables/useDates'

const props = defineProps<{
  date: DateResponse
  // True while the request is on the way.
  pending: boolean
  remove: (date: DateResponse) => Promise<DateOutcome>
}>()

// Closed without deleting. After a deletion the whole card disappears instead.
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
  if (props.pending) {
    return
  }
  failure.value = undefined
  const outcome = await props.remove(props.date)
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
        {{ t('dates.delete.title') }}
      </h2>
      <p
        :id="`${id}-text`"
        class="mt-3 break-words"
      >
        {{ t('dates.delete.text', { title: props.date.title }) }}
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
          {{ t('dates.delete.cancel') }}
        </button>
        <button
          type="button"
          :aria-disabled="props.pending"
          class="min-h-touch rounded-md border-2 border-danger bg-surface px-4 font-strong text-danger aria-disabled:cursor-wait aria-disabled:faded"
          @click="confirm"
        >
          {{ t('dates.delete.confirm') }}
        </button>
      </div>
    </div>
  </dialog>
</template>
