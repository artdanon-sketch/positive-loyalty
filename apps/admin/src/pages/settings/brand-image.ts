import { BRAND_IMAGE_MAX_BYTES } from '@positive/contracts'
import type { BrandImageKind, LogoEdge, UploadBrandImageInput } from '@positive/contracts'

/**
 * Картинка заведения перед отправкой: уменьшить, сжать и понять, какой у логотипа край.
 *
 * ЗАЧЕМ КРАЙ. Логотип часто лежит на своём фоне: голубой квадрат посреди шапки выглядит
 * наклейкой. Ровный фон становится цветом шапки, и квадрат в ней растворяется; прозрачный —
 * ложится как есть; пёстрый — показываем плиткой со скруглением.
 */

const SIDE: Readonly<Record<BrandImageKind, number>> = { logo: 384, cover: 1_000 }
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.45] as const
/** Насколько может гулять цвет края, чтобы считаться ровным: JPEG и лёгкий градиент. */
const EVEN_EDGE = 26

export interface EdgeInfo {
  readonly edge: LogoEdge
  /** Средний цвет края; у прозрачного его нет. */
  readonly color: string | null
}

const hex = (value: number): string => Math.round(value).toString(16).padStart(2, '0')

/** Край картинки по её точкам (RGBA, построчно). Без браузера — чтобы проверить тестом. */
export function describeEdge(pixels: ArrayLike<number>, width: number, height: number): EdgeInfo {
  const at: number[] = []
  for (let x = 0; x < width; x += 1) {
    at.push(x, (height - 1) * width + x)
  }
  for (let y = 1; y < height - 1; y += 1) {
    at.push(y * width, y * width + width - 1)
  }

  const channel = (index: number, offset: number): number => pixels[index * 4 + offset] ?? 0

  if (at.filter((index) => channel(index, 3) < 200).length > at.length / 4) {
    return { edge: 'CLEAR', color: null }
  }

  const mean = [0, 1, 2].map(
    (offset) => at.reduce((sum, index) => sum + channel(index, offset), 0) / at.length,
  )
  const uneven = at.filter((index) =>
    mean.some((value, offset) => Math.abs(channel(index, offset) - value) > EVEN_EDGE),
  ).length

  return {
    // Пара точек букв, вылезших на край, ровный фон пёстрым не делает.
    edge: uneven > at.length / 20 ? 'TILE' : 'BLEND',
    color: `#${mean.map(hex).join('')}`,
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality)
  })

const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let text = ''
  for (const byte of bytes) {
    text += String.fromCharCode(byte)
  }
  return btoa(text)
}

/** null — файл не картинка или не сжимается до предела. */
export async function prepareBrandImage(
  file: Blob,
  kind: BrandImageKind,
): Promise<UploadBrandImageInput | null> {
  const image = await createImageBitmap(file).catch(() => null)
  if (image === null) {
    return null
  }

  // Не влезло и в худшем качестве — уменьшаем вдвое: Safari умеет только PNG, он тяжелее.
  for (const side of [SIDE[kind], SIDE[kind] / 2]) {
    const scale = Math.min(1, side / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (context === null) {
      return null
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const edge =
      kind === 'logo'
        ? describeEdge(
            context.getImageData(0, 0, canvas.width, canvas.height).data,
            canvas.width,
            canvas.height,
          )
        : null

    for (const quality of QUALITIES) {
      const webp = await toBlob(canvas, 'image/webp', quality)
      // Прозрачность JPEG теряет — прозрачному логотипу он не годится.
      const blob =
        webp?.type === 'image/webp' || edge?.edge === 'CLEAR'
          ? webp
          : await toBlob(canvas, 'image/jpeg', quality)

      if (blob !== null && blob.size <= BRAND_IMAGE_MAX_BYTES) {
        return {
          data: await toBase64(blob),
          ...(edge === null ? {} : { edge: edge.edge }),
          ...(edge?.color == null ? {} : { color: edge.color }),
        }
      }
    }
  }

  return null
}
