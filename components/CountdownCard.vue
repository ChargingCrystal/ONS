<script setup lang="ts">
// The time left until the next date (F7).
import type { DateResponse } from '../shared/api-contract'
import type { Countdown } from '../composables/dashboardRules'

const props = defineProps<{
  countdown: Countdown
  // The next date, or null if none is planned.
  meeting: DateResponse | null
}>()

const { t, localeProperties } = useI18n()

const id = useId()

// For example "2 days and 3 hours to go". Parts that are zero are left out.
const timeLeft = computed(() => {
  const countdown = props.countdown
  if (countdown.state !== 'today' && countdown.state !== 'upcoming') {
    return undefined
  }
  const days = countdown.state === 'upcoming' && countdown.days
    ? t('dashboard.countdown.days', countdown.days)
    : undefined
  const hours = countdown.hours ? t('dashboard.countdown.hours', countdown.hours) : undefined
  const time = days && hours ? t('dashboard.countdown.and', { days, hours }) : (days ?? hours)
  return time ? t('dashboard.countdown.left', { time }) : t('dashboard.countdown.lessThanHour')
})

// The large line of the card.
const headline = computed(() => {
  if (props.countdown.state === 'today') {
    return t('dashboard.countdown.today')
  }
  if (props.countdown.state === 'reached') {
    return t('dashboard.countdown.reached')
  }
  return timeLeft.value
})

const meetingText = computed(() => {
  const moment = props.meeting?.meeting_at
  return moment ? formatMeetingTime(moment, localeProperties.value.language!) : undefined
})
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
  >
    <h2
      :id="`${id}-title`"
      class="text-xl"
    >
      {{ t('dashboard.countdown.title') }}
    </h2>

    <template v-if="props.countdown.state === 'none'">
      <p class="text-muted">{{ t('dashboard.countdown.none') }}</p>
      <NuxtLinkLocale
        to="/dates"
        class="inline-flex min-h-touch items-center self-start font-strong text-accent underline"
      >
        {{ t('dashboard.countdown.plan') }}
      </NuxtLinkLocale>
    </template>

    <template v-else>
      <p class="text-2xl font-strong text-accent">{{ headline }}</p>
      <p
        v-if="props.countdown.state === 'today'"
        class="text-lg"
      >
        {{ timeLeft }}
      </p>
      <!-- break-words: a long title without spaces must not widen the page. -->
      <p class="min-w-0 text-lg break-words">{{ props.meeting?.title }}</p>
      <p
        v-if="meetingText"
        class="text-muted"
      >
        <time :datetime="props.meeting!.meeting_at!">{{ meetingText }}</time>
      </p>
    </template>
  </section>
</template>
