import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user.type';
import { CreateTaskLinkDto, TaskLinkResponseDto } from './dto/task-link.dto';
import { TaskLinksService } from './task-links.service';

@ApiTags('task links')
@ApiBearerAuth()
@Controller()
export class TaskLinksController {
  constructor(private readonly links: TaskLinksService) {}

  /** Every link of the task, in both directions. */
  @ApiOkResponse({ type: TaskLinkResponseDto, isArray: true })
  @Get('tasks/:taskId/links')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', ParseIntPipe) taskId: number,
  ) {
    return this.links.list(user.id, taskId);
  }

  /** Any member of the project can link its tasks. */
  @ApiCreatedResponse({ type: TaskLinkResponseDto })
  @Post('tasks/:taskId/links')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body() dto: CreateTaskLinkDto,
  ) {
    return this.links.create(user.id, taskId, dto);
  }

  @ApiNoContentResponse()
  @HttpCode(204)
  @Delete('links/:id')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.links.remove(user.id, id);
  }
}
