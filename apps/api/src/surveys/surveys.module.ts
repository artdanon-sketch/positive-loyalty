import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'
import { SurveyAnswersService } from './survey-answers.service'
import { SurveyBackgroundService } from './survey-background.service'
import { SurveyChatsService } from './survey-chats.service'
import { SurveyGiftsService } from './survey-gifts.service'
import { SurveyTestService } from './survey-test.service'

/** Ответы и подарки опросов. Каналы — Telegram и приложение — живут в IdentityModule. */
@Module({
  imports: [CoreModule],
  providers: [
    SurveyAnswersService,
    SurveyBackgroundService,
    SurveyChatsService,
    SurveyGiftsService,
    SurveyTestService,
  ],
  exports: [SurveyAnswersService, SurveyBackgroundService, SurveyChatsService, SurveyTestService],
})
export class SurveysModule {}
