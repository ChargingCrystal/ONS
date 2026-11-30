import type { DecodedImage } from './preparePhoto'

// Opens an image with the browser and draws it on a canvas. Unit tests replace this,
// because their simulated browser cannot draw; it is checked in a real browser.
export async function decodeInBrowser(file: Blob): Promise<DecodedImage> {
  const address = URL.createObjectURL(file)
  const image = new Image()
  image.src = address
  try {
    // Rejects if the browser cannot read the file.
    await image.decode()
  }
  catch (error) {
    URL.revokeObjectURL(address)
    throw error
  }

  return {
    // Browsers already turn phone photos upright here.
    width: image.naturalWidth,
    height: image.naturalHeight,
    toJpeg(width, height, quality) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const drawing = canvas.getContext('2d')
      if (!drawing) {
        return Promise.resolve(null)
      }
      // JPEG has no transparency, so see-through areas become white.
      drawing.fillStyle = 'white'
      drawing.fillRect(0, 0, width, height)
      drawing.imageSmoothingQuality = 'high'
      drawing.drawImage(image, 0, 0, width, height)
      return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
    },
    release: () => URL.revokeObjectURL(address),
  }
}
