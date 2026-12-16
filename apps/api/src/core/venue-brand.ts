import type { BrandImageKind, LogoEdge, VenueBrand } from '@positive/contracts'

/** Колонки вывески без самих картинок: байты отдаёт только их собственный маршрут. */
export const BRAND_SELECT = {
  tenantId: true,
  color: true,
  logoHash: true,
  logoEdge: true,
  coverHash: true,
} as const

export interface BrandRow {
  readonly tenantId: string
  readonly color: string | null
  readonly logoHash: string | null
  readonly logoEdge: string | null
  readonly coverHash: string | null
}

const path = (tenantId: string, kind: BrandImageKind, hash: string): string =>
  `/venues/${tenantId}/brand/${kind}?v=${hash}`

/** null — заведение ничего не загружало: шапка с названием и цветом из палитры. */
export const toVenueBrand = (row: BrandRow | null | undefined): VenueBrand => ({
  color: row?.color ?? null,
  logo:
    row?.logoHash == null
      ? null
      : {
          path: path(row.tenantId, 'logo', row.logoHash),
          edge: (row.logoEdge ?? 'TILE') as LogoEdge,
        },
  cover: row?.coverHash == null ? null : { path: path(row.tenantId, 'cover', row.coverHash) },
})

/**
 * Вид картинки — по первым байтам, а не по словам браузера. SVG не принимаем: это документ
 * со скриптами, и открытый по прямой ссылке он исполнился бы на адресе нашего API.
 */
export const imageType = (bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null => {
  const ascii = (from: number, to: number): string =>
    String.fromCharCode(...bytes.subarray(from, to))

  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') {
    return 'image/png'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' ? 'image/webp' : null
}
