import { z } from 'zod'

import { InvitePreview } from './referral.js'
import { VenueBrand } from './tenant-brand.js'
import { ProgramMode } from './tenant.js'

/**
 * То же с лицом заведения и ставкой — `?detail=1`, первый экран (16.12.2026). Без `.strict()`
 * и с необязательными полями: ответ читают стоящие сборки, а сервер бывает старше страницы.
 */
export const InvitePreviewDetail = z.object({
  ...InvitePreview.shape,
  brand: VenueBrand.optional(),
  mode: ProgramMode.optional(),
  /** Процент новичка: баллами или, в режиме DISCOUNT, скидкой. */
  earnRate: z.number().min(0).max(50).optional(),
})

export type InvitePreviewDetail = z.infer<typeof InvitePreviewDetail>
