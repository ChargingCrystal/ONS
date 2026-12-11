export const COORDINATE_DECIMALS = 2

const decimalFormat = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: COORDINATE_DECIMALS,
})

export function roundCoordinate(value: number) {
  // Decimal half ties round away from zero without binary multiplication by 100.
  const rounded = Number(decimalFormat.format(value))
  return rounded === 0 ? 0 : rounded
}
