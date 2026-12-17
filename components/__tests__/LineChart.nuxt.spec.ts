import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, test } from 'vitest'
import LineChart from '../LineChart.vue'

const MONTHS = ['2026-10', '2026-11', '2026-12']
const labels = MONTHS.map((key, index) => ({ key, axis: ['Okt.', 'Nov.', 'Dez.'][index]!, full: `${['Okt.', 'Nov.', 'Dez.'][index]} 2026` }))

const props = {
  caption: 'Dates im Verlauf',
  summary: 'Neue Dates: 7.',
  labelHeading: 'Monat',
  labels,
  series: [
    { key: 'monthly', name: 'Pro Monat', values: [1, 6, 0] },
    { key: 'cumulative', name: 'Insgesamt', values: [1, 7, 7] },
  ],
}

async function chart(changes: Partial<typeof props> = {}) {
  return await mountSuspended(LineChart, { props: { ...props, ...changes } })
}

describe('LineChart as a table', () => {
  test('has the caption, a column for the months and one for each series', async () => {
    const wrapper = await chart()

    expect(wrapper.get('caption').text()).toBe('Dates im Verlauf')
    expect(wrapper.findAll('thead th').map(cell => cell.text())).toEqual(['Monat', 'Pro Monat', 'Insgesamt'])
    expect(wrapper.findAll('thead th').every(cell => cell.attributes('scope') === 'col')).toBe(true)
  })

  test('has one row per month with the full month name and every value', async () => {
    const wrapper = await chart()

    const rows = wrapper.findAll('tbody tr').map(row => row.findAll('th, td').map(cell => cell.text()))
    expect(rows).toEqual([
      ['Okt. 2026', '1', '1'],
      ['Nov. 2026', '6', '7'],
      ['Dez. 2026', '0', '7'],
    ])
    expect(wrapper.findAll('tbody th').every(cell => cell.attributes('scope') === 'row')).toBe(true)
  })
})

describe('LineChart as a picture', () => {
  test('says in words what it shows', async () => {
    const wrapper = await chart()

    expect(wrapper.text()).toContain('Neue Dates: 7.')
  })

  test('is hidden from screen readers, which read the table instead', async () => {
    const wrapper = await chart()

    expect(wrapper.get('svg').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('table').element.closest('[aria-hidden="true"]')).toBeNull()
  })

  // Every second month, counted back from the newest. The table has all of them.
  test('names every second month below the lines, ending with the newest', async () => {
    const wrapper = await chart()

    const axis = wrapper.findAll('svg text').map(text => text.text())
    expect(axis).toEqual(expect.arrayContaining(['Okt.', 'Dez.']))
    expect(axis).not.toContain('Nov.')
  })

  test('has a value axis that reaches the largest value, and shows the final total', async () => {
    const wrapper = await chart()

    const texts = wrapper.findAll('svg text').map(text => text.text())
    // The largest value is 7, so the axis runs to 8 in steps of two.
    expect(texts).toEqual(expect.arrayContaining(['0', '2', '4', '6', '8']))
    // The final total is written at the end of the cumulative line.
    expect(texts.filter(text => text === '7')).toHaveLength(1)
  })

  test('draws one line for each series', async () => {
    const wrapper = await chart()

    expect(wrapper.findAll('svg path[d^="M"]')).toHaveLength(2)
  })

  // Colour alone must not tell the lines apart: the legend names them and shows their shape.
  test('has a legend that names every line, with a sample of how it looks', async () => {
    const wrapper = await chart()

    const entries = wrapper.findAll('li')
    expect(entries.map(entry => entry.text())).toEqual(['Pro Monat', 'Insgesamt'])
    const dashes = entries.map(entry => entry.get('svg line').attributes('stroke-dasharray'))
    expect(dashes[0]).not.toBe(dashes[1])
  })

  test('copes with a year without any date', async () => {
    const wrapper = await chart({
      series: [
        { key: 'monthly', name: 'Pro Monat', values: [0, 0, 0] },
        { key: 'cumulative', name: 'Insgesamt', values: [0, 0, 0] },
      ],
    })

    expect(wrapper.findAll('svg path[d^="M"]')).toHaveLength(2)
    expect(wrapper.html()).not.toContain('NaN')
  })
})
