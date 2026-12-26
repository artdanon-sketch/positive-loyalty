import { offerTitle, surveyLocale } from '@positive/contracts'
import type { SurveyGiftWords, SurveyLocale } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import { asGuest, asTenant, type Tx } from './survey-places'
import { localesOf, surveyInclude, type LoadedSurvey } from './survey-step'

/** От чьего имени, на каком языке и с каким подарком опрос говорит с гостем. */
export interface SurveyVoice {
  readonly venue: string
  /** Один на весь опрос: язык гостя, если переведено всё, иначе исходный. */
  readonly locale: SurveyLocale
  readonly gift: SurveyGiftWords | null
  /** Подарков всего; null — опрос без подарка. */
  readonly limit: number | null
}

export const surveyVoice = async (
  tx: Tx,
  survey: LoadedSurvey,
  tenantId: string,
  guestId: string,
  /** Язык экрана. null — тот, на котором гость пользуется картой. */
  screen: SurveyLocale | null = null,
): Promise<SurveyVoice> => {
  await asGuest(tx, guestId)
  await asTenant(tx, tenantId)
  const [guest, participant] = [
    await tx.guest.findUnique({ where: { id: guestId }, select: { locale: true } }),
    await tx.surveyTenant.findUniqueOrThrow({
      where: { surveyId_tenantId: { surveyId: survey.id, tenantId } },
      select: { tenant: { select: { brandName: true } }, giftOffer: { select: { i18n: true } } },
    }),
  ]

  const source = survey.sourceLocale as SurveyLocale
  const own = screen ?? surveyLocale(guest?.locale ?? source)
  const locale = localesOf(survey).includes(own) ? own : source

  return {
    venue: participant.tenant.brandName,
    locale,
    gift: giftWords(survey, participant.giftOffer?.i18n, locale),
    limit: survey.giftLimit,
  }
}

const giftWords = (
  survey: LoadedSurvey,
  i18n: Prisma.JsonValue | undefined,
  locale: SurveyLocale,
): SurveyGiftWords | null => {
  if (survey.giftLimit === null) {
    return null
  }
  return survey.giftPoints === null
    ? { kind: 'CERTIFICATE', title: offerTitle(i18n, locale) ?? '' }
    : { kind: 'POINTS', amount: survey.giftPoints }
}

export const voiceOf = async (
  tx: Tx,
  surveyId: string,
  tenantId: string,
  guestId: string,
  screen: SurveyLocale | null = null,
): Promise<SurveyVoice> => {
  await asGuest(tx, guestId)
  await asTenant(tx, tenantId)
  const survey = await tx.survey.findUniqueOrThrow({
    where: { id: surveyId },
    include: surveyInclude,
  })
  return surveyVoice(tx, survey, tenantId, guestId, screen)
}
