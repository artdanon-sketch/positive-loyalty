import { z } from 'zod'

/**
 * Лицо заведения в приложении гостя: логотип, фото и цвет шапки. docs/02, раздел 5.6.14.
 *
 * Владелец 16.12.2026 утвердил макеты, где первый экран начинается с заведения, а не с
 * пустой карты. Ничего не загружено — шапка с названием и цветом из палитры.
 */

/** Предел картинки. Бэк-офис сжимает сам; больше — не пролезет в обычный запрос к API. */
export const BRAND_IMAGE_MAX_BYTES = 70_000

export const BrandColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'Цвет вида #0a9be8')

/**
 * Край логотипа. CLEAR — фон прозрачный, BLEND — ровный (растворяется в шапке того же
 * цвета), TILE — пёстрый: показываем плиткой, а не прямоугольником посреди шапки.
 */
export const LogoEdge = z.enum(['CLEAR', 'BLEND', 'TILE'])

export type LogoEdge = z.infer<typeof LogoEdge>

/**
 * Адреса — от корня API (`/venues/…/brand/logo?v=…`): своего публичного адреса сервер не
 * знает, а приложение знает. ⚠ Без `.strict()`: ответ читают сборки, стоящие на телефонах.
 */
export const VenueBrand = z.object({
  color: BrandColor.nullable(),
  logo: z.object({ path: z.string().startsWith('/'), edge: LogoEdge.catch('TILE') }).nullable(),
  cover: z.object({ path: z.string().startsWith('/') }).nullable(),
})

export type VenueBrand = z.infer<typeof VenueBrand>

export const BrandImageKind = z.enum(['logo', 'cover'])

export type BrandImageKind = z.infer<typeof BrandImageKind>

export const UploadBrandImageInput = z
  .object({
    /** Картинка в base64, без приставки `data:`. Вид определяет сервер по самим байтам. */
    data: z
      .string()
      .min(16)
      .max(Math.ceil(BRAND_IMAGE_MAX_BYTES / 3) * 4, 'Картинка больше 70 КБ'),
    /** Только у логотипа. */
    edge: LogoEdge.optional(),
    /** Цвет края логотипа: становится цветом шапки. */
    color: BrandColor.optional(),
  })
  .strict()

export type UploadBrandImageInput = z.infer<typeof UploadBrandImageInput>

/** Цвет шапки отдельно от картинки; null — вернуть тон из палитры. */
export const BrandColorInput = z.object({ color: BrandColor.nullable() }).strict()

export type BrandColorInput = z.infer<typeof BrandColorInput>

/** Заведения на экране входа — до входа, поэтому только вывеска. */
export const VenueShowcase = z.object({
  items: z.array(z.object({ tenantId: z.uuid(), brandName: z.string(), brand: VenueBrand })),
})

export type VenueShowcase = z.infer<typeof VenueShowcase>
