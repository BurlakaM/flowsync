import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { AiUsageService } from './ai-usage.service';
import { AiController } from './ai.controller';
import { SubtaskSuggestionsService } from './subtask-suggestions.service';

@Module({
  imports: [TasksModule],
  controllers: [AiController],
  providers: [SubtaskSuggestionsService, AiUsageService],
})
export class AiModule {}
