import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'
import { SurveysModule } from '../surveys/surveys.module'

import { GuestAuthController } from './guest-auth.controller'
import { CardMergeService } from './card-merge.service'
import { GuestAuthService } from './guest-auth.service'
import { GuestJoinController } from './guest-join.controller'
import { GuestJoinService } from './guest-join.service'
import { GuestVenuesController } from './guest-venues.controller'
import { GuestVenuesService } from './guest-venues.service'
import { OrderTicketService } from './order-ticket.service'
import { GuestSiteLinkController } from './site-link.controller'
import { SiteLinkService } from './site-link.service'
import { GuestInvitePreviewController, GuestReferralController } from './guest-referral.controller'
import { GuestReferralService } from './guest-referral.service'
import { GuestPartnerController } from './guest-partner.controller'
import { GuestPartnerService } from './guest-partner.service'
import { GuestReviewsController } from './guest-reviews.controller'
import { GuestReviewsService } from './guest-reviews.service'
import { GuestLoginsController } from './guest-logins.controller'
import { GuestMessagesController } from './guest-messages.controller'
import { GuestMessagesService } from './guest-messages.service'
import { TelegramApiFactory } from './telegram-api.factory'
import { VenueRatingService } from '../core/venue-rating.service'
import { GuestVenueListController } from './guest-venue-list.controller'
import { GuestVenueListService } from './guest-venue-list.service'
import { GuestVenuePageController } from './guest-venue-page.controller'
import { GuestVenuePageService } from './guest-venue-page.service'
import { GuestVisitCardController } from './guest-visit-card.controller'
import { VenueBrandController } from './venue-brand.controller'
import { VenueBotLinkController } from './venue-bot-link.controller'
import { VenueBotLinkService } from './venue-bot-link.service'
import { VenueBotUpdatesService } from './venue-bot-updates.service'
import { GuestCatalogController } from './guest-catalog.controller'
import { GuestCatalogService } from './guest-catalog.service'
import { GuestPromoController } from './guest-promo.controller'
import { GuestPromoService } from './guest-promo.service'
import { GuestPromoCodesController } from './guest-promo-codes.controller'
import { GuestPromoCodesService } from './guest-promo-codes.service'
import { GuestDialogsController } from './guest-dialogs.controller'
import { GuestDialogsService } from './guest-dialogs.service'
import { GuestHistoryController } from './guest-history.controller'
import { GuestHistoryService } from './guest-history.service'
import { GuestNewsController } from './guest-news.controller'
import { DialogBotService } from './dialog-bot.service'
import { DialogService } from './dialog.service'
import { FcmService } from './fcm.service'
import { GuestOrderStore } from './guest-order.store'
import { GuestOrdersController } from './guest-orders.controller'
import { GuestOrdersService } from './guest-orders.service'
import { GuestPushController } from './guest-push.controller'
import { GuestPushService } from './guest-push.service'
import { GuestNotifierService } from './guest-notifier.service'
import { OfferNoticeService } from './offer-notice.service'
import { OrderNoticeService } from './order-notice.service'
import { GuestNoticesController } from './guest-notices.controller'
import { PointsNoticeService } from './points-notice.service'
import { OrderNoticeSweeper } from './order-notice.sweeper'
import { PushService } from './push.service'
import { GuestNewsService } from './guest-news.service'
import { GuestController } from './guest.controller'
import { GuestSocialController } from './guest-social.controller'
import { GuestSurveysController } from './guest-surveys.controller'
import { GuestSurveysService } from './guest-surveys.service'
import { GuestGuard } from './guest.guard'
import { GuestService } from './guest.service'
import { SurveyBotService } from './survey-bot.service'
import { SurveySendService } from './survey-send.service'
import { SurveySweeper } from './survey.sweeper'
import { TelegramBotService } from './telegram-bot.service'
import { TelegramLoginService } from './telegram-login.service'
import { TelegramUpdatesService } from './telegram-updates.service'
import { TelegramUsernameService } from './telegram-username.service'
import { PromoRecipientService } from './promo-recipient.service'

/** Identity: гости, OTP, каналы (docs/01, раздел 2 — структура модулей). */
@Module({
  imports: [CoreModule, SurveysModule],
  controllers: [
    GuestAuthController,
    GuestSocialController,
    GuestController,
    GuestLoginsController,
    GuestReferralController,
    GuestPartnerController,
    GuestInvitePreviewController,
    GuestJoinController,
    GuestVenuesController,
    GuestSiteLinkController,
    VenueBrandController,
    GuestVenuePageController,
    GuestVisitCardController,
    GuestVenueListController,
    GuestReviewsController,
    VenueBotLinkController,
    GuestCatalogController,
    GuestPromoController,
    GuestPromoCodesController,
    GuestHistoryController,
    GuestNewsController,
    GuestPushController,
    GuestOrdersController,
    GuestMessagesController,
    GuestDialogsController,
    GuestNoticesController,
    GuestSurveysController,
  ],
  providers: [
    CardMergeService,
    GuestAuthService,
    GuestService,
    GuestReferralService,
    GuestPartnerService,
    GuestJoinService,
    GuestVenuesService,
    GuestVenuePageService,
    GuestVenueListService,
    VenueRatingService,
    OrderTicketService,
    SiteLinkService,
    GuestReviewsService,
    TelegramApiFactory,
    VenueBotLinkService,
    VenueBotUpdatesService,
    GuestCatalogService,
    GuestPromoService,
    GuestPromoCodesService,
    GuestHistoryService,
    GuestNewsService,
    GuestPushService,
    FcmService,
    PushService,
    GuestOrdersService,
    GuestOrderStore,
    GuestNotifierService,
    DialogService,
    DialogBotService,
    GuestDialogsService,
    OrderNoticeService,
    OfferNoticeService,
    PointsNoticeService,
    OrderNoticeSweeper,
    GuestMessagesService,
    GuestSurveysService,
    SurveyBotService,
    SurveySendService,
    SurveySweeper,
    GuestGuard,
    TelegramBotService,
    TelegramLoginService,
    TelegramUpdatesService,
    TelegramUsernameService,
    PromoRecipientService,
  ],
  // Бот нужен рассылкам (AdminModule): канал доставки один и тот же, и заводить
  // второго клиента Telegram значило бы держать два разных представления о боте.
  exports: [
    SiteLinkService,
    TelegramBotService,
    PushService,
    TelegramApiFactory,
    GuestOrderStore,
    DialogService,
    PointsNoticeService,
    PromoRecipientService,
  ],
})
export class IdentityModule {}
