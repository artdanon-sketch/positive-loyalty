import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'

import { AdminController } from './admin.controller'
import { AdminService } from './admin.service'
import { CertificatesController } from './certificates.controller'
import { CertificatesService } from './certificates.service'
import { ChannelReportService } from './channel-report.service'
import { ChannelsController } from './channels.controller'
import { ChannelsService } from './channels.service'
import { DashboardService } from './dashboard.service'
import { ProgramSettingsController } from './program-settings.controller'
import { ProgramSettingsService } from './program-settings.service'
import { SaleKindsController } from './sale-kinds.controller'
import { SaleKindsService } from './sale-kinds.service'
import { GuestGiftsController } from './guest-gifts.controller'
import { GuestGiftsService } from './guest-gifts.service'
import { GuestReferralCashController } from './guest-referral-cash.controller'
import { PartnersController } from './partners.controller'
import { PartnersService } from './partners.service'
import { GuestReferralCashService } from './guest-referral-cash.service'
import { GuestTierController } from './guest-tier.controller'
import { GuestTierService } from './guest-tier.service'
import { GuestNoteController } from './guest-note.controller'
import { GuestNoteService } from './guest-note.service'
import { GuestPointsController } from './guest-points.controller'
import { GuestPointsService } from './guest-points.service'
import { GuestTagsController } from './guest-tags.controller'
import { GuestTagsService } from './guest-tags.service'
import { TagsController } from './tags.controller'
import { TagsService } from './tags.service'
import { StaffController } from './staff.controller'
import { StuckReceiptsController } from './stuck-receipts.controller'
import { StuckReceiptsService } from './stuck-receipts.service'
import { OffersController } from './offers.controller'
import { OffersService } from './offers.service'
import { PointsNetworkController } from './points-network.controller'
import { PointsNetworkService } from './points-network.service'
import { SpecialOffersService } from './special-offers.service'
import { ReportsController } from './reports.controller'
import { ReportsService } from './reports.service'
import { IdentityModule } from '../identity/identity.module'

import { AutomationRunService } from './automation-run.service'
import { AutomationController } from './automation.controller'
import { AutomationService } from './automation.service'
import { AutomationSweeper } from './automation.sweeper'
import { BroadcastGiftService } from './broadcast-gift.service'
import { BroadcastSendService } from './broadcast-send.service'
import { BroadcastSweeper } from './broadcast.sweeper'
import { BroadcastsController } from './broadcasts.controller'
import { BroadcastsService } from './broadcasts.service'
import { TenantBrandController } from './tenant-brand.controller'
import { TenantBrandService } from './tenant-brand.service'
import { TenantProfileController } from './tenant-profile.controller'
import { TenantProfileService } from './tenant-profile.service'
import { DialogsController } from './dialogs.controller'
import { DialogsService } from './dialogs.service'
import { GuestAudienceService } from './guest-audience.service'
import { GuestReachService } from './guest-reach.service'
import { SurveysController } from './surveys.controller'
import { SurveyResultsService } from './survey-results.service'
import { SurveysService } from './surveys.service'
import { GuestBirthdaysService } from './guest-birthdays.service'
import { MessagesController } from './messages.controller'
import { MessagesService } from './messages.service'
import { ReviewsController } from './reviews.controller'
import { ReviewsService } from './reviews.service'
import { SecurityController } from './security.controller'
import { SecurityService } from './security.service'
import { NewsController } from './news.controller'
import { IntegrationController } from './integration.controller'
import { IntegrationService } from './integration.service'
import { CatalogController } from './catalog.controller'
import { CatalogService } from './catalog.service'
import { VenueBotController } from './venue-bot.controller'
import { VenueBotService } from './venue-bot.service'
import { NewsService } from './news.service'
import { NetworkGuestsService } from './network-guests.service'
import { OverviewController, OwnerNetworkController } from './overview.controller'
import { OverviewService } from './overview.service'
import { TodayController } from './today.controller'
import { TodayService } from './today.service'
import { StaffService } from './staff.service'
import { VisitCardController } from './visit-card.controller'
import { AdminVisitCardService } from './visit-card.service'

/** API бэк-офиса заведения. Всё внутри закрыто глобальным TenantGuard. */
@Module({
  imports: [CoreModule, IdentityModule],
  controllers: [
    PointsNetworkController,
    AdminController,
    ProgramSettingsController,
    SaleKindsController,
    VisitCardController,
    StaffController,
    GuestGiftsController,
    GuestTierController,
    GuestReferralCashController,
    PartnersController,
    GuestPointsController,
    GuestNoteController,
    TagsController,
    GuestTagsController,
    StuckReceiptsController,
    OffersController,
    ChannelsController,
    ReportsController,
    CertificatesController,
    ReviewsController,
    MessagesController,
    DialogsController,
    AutomationController,
    IntegrationController,
    VenueBotController,
    CatalogController,
    TenantBrandController,
    TenantProfileController,
    BroadcastsController,
    SurveysController,
    TodayController,
    OverviewController,
    OwnerNetworkController,
    SecurityController,
    NewsController,
  ],
  providers: [
    AdminService,
    DashboardService,
    ProgramSettingsService,
    SaleKindsService,
    AdminVisitCardService,
    StaffService,
    GuestGiftsService,
    GuestTierService,
    GuestReferralCashService,
    PartnersService,
    GuestPointsService,
    GuestNoteService,
    TagsService,
    GuestTagsService,
    StuckReceiptsService,
    OffersService,
    SpecialOffersService,
    PointsNetworkService,
    ChannelsService,
    ChannelReportService,
    ReportsService,
    CertificatesService,
    ReviewsService,
    MessagesService,
    DialogsService,
    BroadcastsService,
    BroadcastSendService,
    BroadcastGiftService,
    BroadcastSweeper,
    AutomationService,
    AutomationRunService,
    AutomationSweeper,
    IntegrationService,
    VenueBotService,
    CatalogService,
    TenantBrandService,
    TenantProfileService,
    GuestAudienceService,
    GuestReachService,
    SurveyResultsService,
    SurveysService,
    GuestBirthdaysService,
    TodayService,
    OverviewService,
    NetworkGuestsService,
    SecurityService,
    NewsService,
  ],
})
export class AdminModule {}
