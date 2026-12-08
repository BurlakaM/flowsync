import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user.type';
import { AiStatusDto, SubtaskSuggestionsDto } from './dto/ai-response.dto';
import { SubtaskSuggestionsService } from './subtask-suggestions.service';

@ApiTags('ai')
@ApiBearerAuth()
@Controller()
export class AiController {
  constructor(private readonly suggestions: SubtaskSuggestionsService) {}

  @ApiOkResponse({ type: AiStatusDto })
  @Get('ai/status')
  status(): AiStatusDto {
    return this.suggestions.status();
  }

  @ApiOperation({
    summary: 'Suggest subtasks with an AI model; nothing is saved',
  })
  @ApiOkResponse({ type: SubtaskSuggestionsDto })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('tasks/:id/subtask-suggestions')
  @HttpCode(200)
  suggest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.suggestions.suggest(user.id, id);
  }
}
