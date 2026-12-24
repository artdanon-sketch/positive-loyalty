import { z } from 'zod'

/**
 * «Единая сеть» баллов: заведения одного владельца — один баланс гостя.
 * Бриф D:/claude-work/network-points/БРИФ.md, решения владельца 18.12 и 23.12.2026.
 * docs/02, раздел 5.21.
 */

/** Заведение владельца: в сети или нет. */
export const PointsNetworkVenue = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string().min(1),
    inNetwork: z.boolean(),
  })
  .strict()
export type PointsNetworkVenue = z.infer<typeof PointsNetworkVenue>

/** Что будет при выключении: сколько гостей и баллов переедет в заведение последнего визита. */
export const PointsNetworkSplitPreview = z
  .object({
    guests: z.number().int().nonnegative(),
    points: z.number().int().nonnegative(),
  })
  .strict()
export type PointsNetworkSplitPreview = z.infer<typeof PointsNetworkSplitPreview>

export const PointsNetworkState = z
  .object({
    enabled: z.boolean(),
    /** Включать и выключать может только владелец, вошедший из POSik: так видна его сеть. */
    canManage: z.boolean(),
    /** Включено — заведения сети; выключено — заведения владельца, которые можно объединить. */
    venues: z.array(PointsNetworkVenue),
    /** Гостей с картами в нескольких заведениях сети; 0, пока сеть выключена. */
    sharedGuests: z.number().int().nonnegative(),
    /** Только у включённой сети. */
    split: PointsNetworkSplitPreview.nullable(),
  })
  .strict()
export type PointsNetworkState = z.infer<typeof PointsNetworkState>

export const EnablePointsNetworkInput = z
  .object({
    /** Заведения сети, включая открытое. Правила баллов берутся из открытого. */
    tenantIds: z.array(z.uuid()).min(2).max(50),
  })
  .strict()
export type EnablePointsNetworkInput = z.infer<typeof EnablePointsNetworkInput>

export const DisablePointsNetworkResult = z
  .object({
    venues: z.number().int().nonnegative(),
    guests: z.number().int().nonnegative(),
    points: z.number().int().nonnegative(),
  })
  .strict()
export type DisablePointsNetworkResult = z.infer<typeof DisablePointsNetworkResult>

/** «Накопил в Kefir — потратил в ThaiNuki»: баллы по заведениям сети, без денег. */
export const PointsNetworkReportRow = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string().min(1),
    /** Начислено здесь за период. */
    earned: z.number().int().nonnegative(),
    /** Потрачено здесь за период. */
    redeemed: z.number().int().nonnegative(),
    /** Остаток на картах этого заведения сейчас; минус — здесь тратят накопленное у соседей. */
    outstanding: z.number().int(),
  })
  .strict()
export type PointsNetworkReportRow = z.infer<typeof PointsNetworkReportRow>

export const PointsNetworkReportQuery = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .strict()
export type PointsNetworkReportQuery = z.infer<typeof PointsNetworkReportQuery>

export const PointsNetworkReport = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    rows: z.array(PointsNetworkReportRow),
  })
  .strict()
export type PointsNetworkReport = z.infer<typeof PointsNetworkReport>
