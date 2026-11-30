<script setup lang="ts">
// What a visitor can do on the start page: register or sign in, or open the dashboard.
const { t } = useI18n()
const session = useSessionStore()

// The server cannot know the session, so it renders the signed-out links.
// "onMounted" runs only in the browser, which then asks for the session.
onMounted(() => session.init())
</script>

<template>
  <!--
    Two columns in every state: two links side by side, or one across both.
    So the page does not move when the session turns out to be signed in.
  -->
  <div class="grid w-full max-w-form grid-cols-2 gap-3">
    <NuxtLinkLocale
      v-if="session.isSignedIn"
      to="/dashboard"
      class="col-span-2 flex min-h-touch items-center justify-center rounded-md border border-accent bg-accent px-3 font-strong text-on-accent"
    >
      {{ t('landing.dashboard') }}
    </NuxtLinkLocale>
    <template v-else>
      <!-- Both links have a border, so they are equally high. -->
      <NuxtLinkLocale
        to="/register"
        class="flex min-h-touch items-center justify-center rounded-md border border-accent bg-accent px-3 font-strong text-on-accent"
      >
        {{ t('landing.register') }}
      </NuxtLinkLocale>
      <NuxtLinkLocale
        to="/login"
        class="flex min-h-touch items-center justify-center rounded-md border border-field bg-surface px-3 font-strong"
      >
        {{ t('landing.signIn') }}
      </NuxtLinkLocale>
    </template>
  </div>
</template>
