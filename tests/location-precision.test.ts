import { expect, test } from 'vitest'
import { roundCoordinate } from '../shared/location-precision'

test.each([
  [52.1234, 52.12],
  [1.005, 1.01],
  [-1.005, -1.01],
  [-12.345, -12.35],
  [0.004, 0],
  [-0.004, 0],
  [-89.999, -90],
  [179.999, 180],
])('rounds %s to %s in decimal degrees', (value, rounded) => {
  expect(roundCoordinate(value)).toBe(rounded)
})
