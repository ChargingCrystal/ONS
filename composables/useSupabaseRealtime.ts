import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'

// The one place that reaches the Realtime part of the Supabase client. Like useSupabaseAuth.ts,
// it exists only in the browser and only when the app is configured; otherwise it is undefined.
// Realtime carries signals only. Data still comes from /api/* through useApi().
export function useSupabaseRealtime() {
  const supabase = useNuxtApp().$supabase as SupabaseClient | undefined
  if (!supabase) {
    return undefined
  }

  return {
    // Private, because the server only lets a user into the topic of their own id.
    channel(topic: string): RealtimeChannel {
      return supabase.channel(topic, { config: { private: true } })
    },
    removeChannel(channel: RealtimeChannel) {
      return supabase.removeChannel(channel)
    },
    // Hands the token of the current session to the connection. supabase-js already does this after
    // every sign-in and token refresh (composables/__tests__/realtimeAuth.spec.ts pins that).
    // It is also done before a channel joins, so that a private channel never joins with an old token.
    setAuth() {
      return supabase.realtime.setAuth()
    },
  }
}
