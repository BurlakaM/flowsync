import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bug,
  ChevronsUp,
  Equal,
  type LucideIcon,
} from 'lucide-react';
import type { TaskPriority, TaskType } from '../types';

/** The shape of the arrow says how important a task is; the color only adds to it. */
export const PRIORITY_ICONS: Record<TaskPriority, LucideIcon> = {
  LOW: ArrowDown,
  MEDIUM: Equal,
  HIGH: ArrowUp,
  URGENT: ChevronsUp,
};

export const TYPE_ICONS: Record<TaskType, LucideIcon | null> = {
  // An ordinary task is the default, so it gets no icon: only the exceptions stand out.
  TASK: null,
  BUG: Bug,
  STORY: BookOpen,
};
