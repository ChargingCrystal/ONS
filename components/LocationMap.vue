<script setup lang="ts">
// The map of both locations (F6): both places, a line between them and the midpoint.
// Leaflet is loaded in the browser only, in a chunk of its own (composables/loadLeaflet.ts).
// What to show comes from composables/mapRules.ts. The distance and the midpoint are also given as text.
import type { Place, PointKind } from '../composables/mapRules'

const props = defineProps<{
  // The values the API rounded. Null while a place is not saved.
  mine: Place | null
  partner: Place | null
  midpoint: Place | null
}>()

const { t, locale } = useI18n()

const id = useId()
const container = useTemplateRef<HTMLDivElement>('container')
const status = ref<'loading' | 'ready' | 'failed'>('loading')

const points = computed(() => mapPoints({ mine: props.mine, partner: props.partner, midpoint: props.midpoint }))
const signature = computed(() => mapSignature(points.value))
// Only the kinds on the map are explained below it.
const legend = computed(() => points.value.map(point => point.kind))

// The attribution that OpenStreetMap asks for.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const LEAFLET_LINK = '<a href="https://leafletjs.com">Leaflet</a>'
const MAX_TILE_ZOOM = 19

// Own markers need no image files, which the bundler would not find for the default icon.
// The shapes differ as well as the colours: round for people, a diamond for the midpoint.
const MARKER_SIZE = 24
const FIT_PADDING = 32
const LINE_WEIGHT = 3
const LINE_DASH = '8 8'
const markerClasses: Record<PointKind, string> = {
  mine: 'rounded-full border-2 border-surface bg-accent',
  partner: 'rounded-full border-2 border-surface bg-ink',
  midpoint: 'rotate-45 border-2 border-accent bg-surface',
}
// The same symbols next to the explanations, so that they can be matched with the map.
const legendClasses: Record<PointKind, string> = {
  mine: 'rounded-full bg-accent',
  partner: 'rounded-full bg-ink',
  midpoint: 'rotate-45 border-2 border-accent bg-surface',
}

// Leaflet objects. They are not reactive on purpose.
let leaflet: any
let map: any
let layer: any
let gone = false

const statusText = computed(() => {
  if (status.value === 'loading') {
    return t('location.map.loading')
  }
  return status.value === 'failed' ? t('location.map.failed') : ''
})

// Puts the markers and the line on the map. The view only moves if "refit" is true.
function draw(refit: boolean) {
  layer.clearLayers()
  if (refit) {
    const view = mapView(points.value)
    if (view.kind === 'point') {
      map.setView([view.center.lat, view.center.lon], view.zoom)
    }
    else if (view.kind === 'bounds') {
      map.fitBounds(view.bounds, { padding: [FIT_PADDING, FIT_PADDING], maxZoom: MAX_FIT_ZOOM })
    }
  }

  for (const point of points.value) {
    const label = t(markerLabelKey(point.kind))
    // The marker is a button for the keyboard. Its text is the name that screen readers read.
    const icon = leaflet.divIcon({
      className: markerClasses[point.kind],
      html: `<span class="sr-only">${label}</span>`,
      iconSize: [MARKER_SIZE, MARKER_SIZE],
    })
    leaflet.marker([point.lat, point.lon], { icon, title: label, keyboard: true }).addTo(layer)
  }

  const line = mapLine(points.value)
  if (line) {
    leaflet.polyline(
      line.map(place => [place.lat, place.lon]),
      { className: 'stroke-accent', weight: LINE_WEIGHT, dashArray: LINE_DASH, interactive: false },
    ).addTo(layer)
  }
}

function create() {
  map = leaflet.map(container.value, {
    zoomControl: false,
    // The page scrolls with the wheel. A phone pans with one finger, so the page must stay scrollable.
    scrollWheelZoom: false,
    dragging: !leaflet.Browser.mobile,
  })
  map.attributionControl.setPrefix(LEAFLET_LINK)
  leaflet.control.zoom({ zoomInTitle: t('location.map.zoomIn'), zoomOutTitle: t('location.map.zoomOut') }).addTo(map)
  leaflet.tileLayer(TILES, { maxZoom: MAX_TILE_ZOOM, attribution: ATTRIBUTION }).addTo(map)
  layer = leaflet.layerGroup().addTo(map)
  draw(true)
}

onMounted(async () => {
  try {
    leaflet = await loadLeaflet()
    // The person may have left the page while Leaflet was on its way.
    if (gone || !container.value) {
      return
    }
    create()
    status.value = 'ready'
  }
  catch {
    if (!gone) {
      status.value = 'failed'
    }
  }
})

// A moved, new or deleted place changes the view. The same places again, as after a refresh, do not.
watch(signature, () => {
  if (map) {
    draw(true)
  }
})

// The marker texts follow the language, and the view stays.
watch(locale, () => {
  if (map) {
    draw(false)
  }
})

onBeforeUnmount(() => {
  gone = true
  map?.remove()
  map = undefined
})
</script>

<template>
  <section
    :aria-labelledby="`${id}-title`"
    class="flex flex-col gap-3"
  >
    <h2
      :id="`${id}-title`"
      class="text-xl"
    >
      {{ t('location.map.title') }}
    </h2>
    <!-- Stays in the page, so that screen readers announce a failure. -->
    <p
      role="status"
      class="text-muted empty:sr-only"
    >
      {{ statusText }}
    </p>

    <!--
      "isolate" keeps the layers of the map below the navigation and dialogs.
      Leaflet makes the container focusable, so that the arrow keys move the map.
    -->
    <div
      v-if="status !== 'failed'"
      ref="container"
      role="group"
      :aria-label="t('location.map.label')"
      class="isolate h-map w-full rounded-lg border border-line md:h-map-wide"
    />

    <ul
      v-if="status !== 'failed'"
      class="flex flex-wrap gap-x-6 gap-y-2"
    >
      <li
        v-for="kind in legend"
        :key="kind"
        class="flex items-center gap-2"
      >
        <span
          aria-hidden="true"
          class="size-4 shrink-0"
          :class="legendClasses[kind]"
        />
        {{ t(markerLabelKey(kind)) }}
      </li>
    </ul>

    <p class="text-sm text-muted">
      {{ status === 'failed' ? t('location.map.failedAlternative') : t('location.map.alternative') }}
    </p>
  </section>
</template>
