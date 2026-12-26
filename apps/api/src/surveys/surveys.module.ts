import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'
import { SurveyAnswersService } from './survey-answers.service'
import { SurveyBackgroundService } from './survey-background.service'
import { SurveyGiftsService } from './survey-gifts.service'
import { SurveySweeper } from './survey.sweeper'

/** Ответы и подарки опросов. Каналы (Telegram, приложение) зовут `SurveyAnswersService`. */
@Module({
  imports: [CoreModule],
  providers: [SurveyAnswersService, SurveyGiftsService, SurveyBackgroundService, SurveySweeper],
  exports: [SurveyAnswersService],
})
export class SurveysModule {}
