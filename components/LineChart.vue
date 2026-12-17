<script setup lang="ts">
// A line chart for one or two series over the same months, drawn as SVG without a library.
// Like BarChart it is backed by a table: the picture is hidden from screen readers, who get
// the table with the name and every value of each month. The lines differ in shape (solid or
// dashed, round or square marks) and are named in a legend, so colour is never the only hint.
const props = defineProps<{
  caption: string
  // The picture in words, shown above the chart.
  summary: string
  // Name of the first table column.
  labelHeading: string
  // One entry per point of a line: a short name for the axis, a long one for the table.
  labels: { key: string, axis: string, full: string }[]
  // At most two lines, each with one value per label. The last value of the last line is written
  // next to the line, so the total can be read without the table.
  series: { key: string, name: string, values: number[] }[]
}>()

// The drawing is scaled to the width of its box, so these are chart units and not pixels.
const WIDTH = 320
const HEIGHT = 200
const plot = { left: 30, right: 304, top: 16, bottom: 164 }
const AXIS_LABEL_Y = 186
const FONT_SIZE = 11
const MARK_SIZE = 3

// The first line is solid with round marks, the second one is dashed with square marks.
const looks = [
  { stroke: 'stroke-accent', fill: 'fill-accent', dashes: undefined, mark: 'circle' },
  { stroke: 'stroke-ink', fill: 'fill-ink', dashes: '6 4', mark: 'square' },
] as const

const ticks = computed(() => niceTicks(Math.max(0, ...props.series.flatMap(line => line.values))))
const axisMax = computed(() => ticks.value.at(-1)!)

// The height of each tick: the point of a single value, seen from the side.
const tickRows = computed(() => ticks.value.map(value => ({
  value,
  y: plotPoints([value], axisMax.value, plot)[0]!.y,
})))

// The months with a name on the axis, at the same positions as the points of the lines.
const axisLabels = computed(() => {
  const xs = plotPoints(props.labels.map(() => 0), 1, plot).map(point => point.x)
  return axisLabelIndexes(props.labels.length).map(index => ({
    key: props.labels[index]!.key,
    text: props.labels[index]!.axis,
    x: xs[index],
  }))
})

const lines = computed(() => props.series.map((line, index) => {
  const points = plotPoints(line.values, axisMax.value, plot)
  return {
    ...line,
    ...looks[Math.min(index, looks.length - 1)]!,
    points,
    path: linePath(points),
    last: index === props.series.length - 1 ? points.at(-1) : undefined,
    total: line.values.at(-1),
  }
}))
</script>

<template>
  <figure class="flex flex-col gap-3">
    <!-- The table below carries the caption for screen readers. -->
    <p
      aria-hidden="true"
      class="font-heading text-xl"
    >
      {{ props.caption }}
    </p>
    <p class="text-muted">{{ props.summary }}</p>

    <svg
      aria-hidden="true"
      :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
      class="h-auto w-full"
    >
      <g
        v-for="tick in tickRows"
        :key="tick.value"
      >
        <line
          :x1="plot.left"
          :x2="plot.right"
          :y1="tick.y"
          :y2="tick.y"
          class="stroke-line"
        />
        <text
          :x="plot.left - 6"
          :y="tick.y + 3.5"
          text-anchor="end"
          :font-size="FONT_SIZE"
          class="fill-muted"
        >{{ tick.value }}</text>
      </g>

      <text
        v-for="label in axisLabels"
        :key="label.key"
        :x="label.x"
        :y="AXIS_LABEL_Y"
        text-anchor="middle"
        :font-size="FONT_SIZE"
        class="fill-muted"
      >{{ label.text }}</text>

      <g
        v-for="line in lines"
        :key="line.key"
      >
        <path
          :d="line.path"
          fill="none"
          stroke-width="2"
          stroke-linejoin="round"
          :stroke-dasharray="line.dashes"
          :class="line.stroke"
        />
        <template
          v-for="(point, index) in line.points"
          :key="index"
        >
          <circle
            v-if="line.mark === 'circle'"
            :cx="point.x"
            :cy="point.y"
            :r="MARK_SIZE"
            :class="line.fill"
          />
          <rect
            v-else
            :x="point.x - MARK_SIZE"
            :y="point.y - MARK_SIZE"
            :width="MARK_SIZE * 2"
            :height="MARK_SIZE * 2"
            :class="line.fill"
          />
        </template>
        <text
          v-if="line.last"
          :x="line.last.x"
          :y="line.last.y - 8"
          text-anchor="end"
          :font-size="FONT_SIZE + 1"
          font-weight="600"
          class="fill-ink"
        >{{ line.total }}</text>
      </g>
    </svg>

    <ul
      aria-hidden="true"
      class="flex flex-wrap gap-x-6 gap-y-2 text-sm"
    >
      <li
        v-for="line in lines"
        :key="line.key"
        class="flex items-center gap-2"
      >
        <svg
          viewBox="0 0 24 10"
          width="24"
          height="10"
        >
          <line
            x1="0"
            x2="24"
            y1="5"
            y2="5"
            stroke-width="2"
            :stroke-dasharray="line.dashes"
            :class="line.stroke"
          />
          <circle
            v-if="line.mark === 'circle'"
            cx="12"
            cy="5"
            :r="MARK_SIZE"
            :class="line.fill"
          />
          <rect
            v-else
            x="9"
            y="2"
            :width="MARK_SIZE * 2"
            :height="MARK_SIZE * 2"
            :class="line.fill"
          />
        </svg>
        {{ line.name }}
      </li>
    </ul>

    <table class="sr-only">
      <caption>{{ props.caption }}</caption>
      <thead>
        <tr>
          <th scope="col">{{ props.labelHeading }}</th>
          <th
            v-for="line in props.series"
            :key="line.key"
            scope="col"
          >
            {{ line.name }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(label, index) in props.labels"
          :key="label.key"
        >
          <th scope="row">{{ label.full }}</th>
          <td
            v-for="line in props.series"
            :key="line.key"
          >
            {{ line.values[index] }}
          </td>
        </tr>
      </tbody>
    </table>
  </figure>
</template>
