// Loads Leaflet and its stylesheet when a map is about to be shown. Both go into a separate chunk,
// so people who never open the location page do not download them. Browser only.
// Tests replace this function with a stand-in.
export async function loadLeaflet() {
  const [leaflet] = await Promise.all([
    import('leaflet'),
    import('leaflet/dist/leaflet.css'),
  ])
  // Depending on the bundler, the library is the module itself or its default export.
  return leaflet.default ?? leaflet
}
