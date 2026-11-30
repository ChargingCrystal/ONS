<script setup lang="ts">
// The public start page. It is rendered on the server (routeRules in nuxt.config.ts),
// so search engines and first-time visitors get the text right away.
const { t } = useI18n()

definePageMeta({ access: 'public' })
// app.vue adds " · Ons" to the title.
useSeoMeta({
  title: () => t('landing.title'),
  description: () => t('landing.description'),
})

// Only what the app really does today. Each key has a title and a text in i18n.
const features = ['dates', 'distance', 'countdown'] as const
</script>

<template>
  <div class="flex flex-col gap-12">
    <section class="flex flex-col items-center gap-4 text-center">
      <!-- A text wordmark until the logo is ready. -->
      <p class="font-heading text-2xl text-accent">{{ t('app.name') }}</p>
      <h1 class="text-2xl break-words hyphens-auto">{{ t('landing.heading') }}</h1>
      <p class="max-w-form text-lg text-muted">{{ t('landing.subline') }}</p>
      <LandingActions />
      <p class="max-w-form text-sm text-muted">{{ t('landing.pairing') }}</p>
    </section>

    <!-- One column on phones, three from the "md" breakpoint on. -->
    <ul class="grid gap-4 md:grid-cols-3">
      <li
        v-for="feature in features"
        :key="feature"
        class="min-w-0"
      >
        <LandingFeature
          :title="t(`landing.features.${feature}.title`)"
          :text="t(`landing.features.${feature}.text`)"
        />
      </li>
    </ul>
  </div>
</template>
