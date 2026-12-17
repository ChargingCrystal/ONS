import type { Ref } from 'vue'
import type { DateResponse } from '../shared/api-contract'
import type { DateOutcome } from './useDates'

// What a card and a table row need to show one date.
export interface DateItemProps {
  date: DateResponse
  // True while a request for this date is on the way.
  pending: boolean
  toggle: (date: DateResponse) => Promise<DateOutcome>
  remove: (date: DateResponse) => Promise<DateOutcome>
}

// The two actions of one date, so that a card and a table row behave the same.
// "deleteButton" gets the focus back when the question is closed without deleting.
export function useDateActions(props: DateItemProps, deleteButton: Readonly<Ref<HTMLButtonElement | null>>) {
  const { localeProperties } = useI18n()

  const failure = ref<string>()
  const asking = ref(false)

  const done = computed(() => props.date.status === 'done')

  const meetingText = computed(() => {
    const moment = props.date.meeting_at
    return moment ? formatMeetingTime(moment, localeProperties.value.language!) : undefined
  })

  async function toggleStatus() {
    if (props.pending) {
      return
    }
    failure.value = undefined
    const outcome = await props.toggle(props.date)
    failure.value = outcome.messageKey
  }

  function askToDelete() {
    if (!props.pending) {
      failure.value = undefined
      asking.value = true
    }
  }

  // The question was closed without deleting.
  async function closeQuestion() {
    asking.value = false
    await nextTick()
    deleteButton.value?.focus()
  }

  return { failure, asking, done, meetingText, toggleStatus, askToDelete, closeQuestion }
}
