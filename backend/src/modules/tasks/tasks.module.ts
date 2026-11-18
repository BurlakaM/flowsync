import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { TaskLinksController } from './task-links.controller';
import { TaskLinksService } from './task-links.service';
import { TasksController } from './tasks.controller';
import { TasksSearchService } from './tasks-search.service';
import { TasksService } from './tasks.service';

@Module({
  imports: [ProjectsModule],
  controllers: [TasksController, TaskLinksController],
  providers: [TasksService, TasksSearchService, TaskLinksService],
  exports: [TasksService],
})
export class TasksModule {}
