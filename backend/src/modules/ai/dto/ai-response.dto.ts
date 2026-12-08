import { TaskPriority } from '@prisma/client';

export class AiStatusDto {
  enabled!: boolean;
  /** Where task texts are sent; null when AI features are off. */
  provider!: string | null;
}

export class SubtaskSuggestionDto {
  name!: string;
  description!: string;
  priority!: TaskPriority;
}

export class SubtaskSuggestionsDto {
  items!: SubtaskSuggestionDto[];
}
