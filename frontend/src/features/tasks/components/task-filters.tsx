import {
  ArrowUpDown,
  CalendarClock,
  Flag,
  Shapes,
  Tag as TagIcon,
  Users,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SearchField } from '@/components/form/search-field';
import { Button } from '@/components/ui/button';
import { OptionSelect } from '@/components/ui/option-select';
import {
  PRIORITY_LABELS,
  SORT_OPTIONS,
  TASK_PRIORITIES,
  TASK_TYPES,
  TYPE_LABELS,
} from '../constants';
import type {
  AssigneeOption,
  Tag,
  TaskFilters,
  TaskPriority,
  TaskType,
} from '../types';
import { CLEARED_FILTERS, hasActiveFilters } from '../utils/task-filters';

interface TaskFiltersProps {
  filters: TaskFilters;
  onChange: (changes: Partial<TaskFilters>) => void;
  assignees: AssigneeOption[];
  tags: Tag[];
  /** False while the page shows its own "clear filters" button (an empty result). */
  showClear?: boolean;
}

const toNumber = (value: string) => (value ? Number(value) : undefined);

/** Controls above the list. The state lives in the URL, so every change goes up through `onChange`. */
export function TaskFiltersBar({
  filters,
  onChange,
  assignees,
  tags,
  showClear = true,
}: TaskFiltersProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchField
        // The key resets the uncontrolled input when the URL changes (back button, clear).
        key={filters.search ?? ''}
        label={t('Search tasks')}
        defaultValue={filters.search ?? ''}
        className="w-full sm:w-80"
        onSearch={(search) =>
          // A new search shows the best matches first; clearing it returns to the default order.
          onChange({
            search: search || undefined,
            ...(search
              ? { sortBy: 'relevance', order: 'desc' }
              : filters.sortBy === 'relevance'
                ? { sortBy: 'createdAt', order: 'desc' }
                : {}),
          })
        }
      />

      <OptionSelect
        variant="pill"
        tinted
        prefix={<Users className="size-4" />}
        aria-label={t('Assignee')}
        value={filters.assigneeId?.toString() ?? ''}
        onValueChange={(value) => onChange({ assigneeId: toNumber(value) })}
        options={[
          { value: '', label: t('Anyone') },
          ...assignees.map((person) => ({
            value: String(person.id),
            label: person.name,
          })),
        ]}
      />

      <OptionSelect
        variant="pill"
        tinted
        prefix={<Flag className="size-4" />}
        aria-label={t('Priority')}
        value={filters.priority ?? ''}
        onValueChange={(value) =>
          onChange({
            priority: (value || undefined) as TaskPriority | undefined,
          })
        }
        options={[
          { value: '', label: t('Any priority') },
          ...TASK_PRIORITIES.map((priority) => ({
            value: priority,
            label: t(PRIORITY_LABELS[priority]),
          })),
        ]}
      />

      <OptionSelect
        variant="pill"
        tinted
        prefix={<Shapes className="size-4" />}
        aria-label={t('Type')}
        value={filters.type ?? ''}
        onValueChange={(value) =>
          onChange({ type: (value || undefined) as TaskType | undefined })
        }
        options={[
          { value: '', label: t('Any type') },
          ...TASK_TYPES.map((type) => ({
            value: type,
            label: t(TYPE_LABELS[type]),
          })),
        ]}
      />

      <Button
        variant={filters.overdue ? 'secondary' : 'outline'}
        size="sm"
        aria-pressed={filters.overdue === true}
        onClick={() =>
          onChange({ overdue: filters.overdue ? undefined : true })
        }
      >
        <CalendarClock data-icon="inline-start" />
        {t('Overdue')}
      </Button>

      <OptionSelect
        variant="pill"
        tinted
        prefix={<TagIcon className="size-4" />}
        aria-label={t('Tag')}
        value={filters.tagId?.toString() ?? ''}
        onValueChange={(value) => onChange({ tagId: toNumber(value) })}
        options={[
          { value: '', label: t('Any tag') },
          ...tags.map((tag) => ({ value: String(tag.id), label: tag.name })),
        ]}
      />

      <OptionSelect
        variant="pill"
        prefix={<ArrowUpDown className="size-4" />}
        aria-label={t('Sort by')}
        value={`${filters.sortBy}:${filters.order}`}
        onValueChange={(value) => {
          const option = SORT_OPTIONS.find((item) => item.value === value);
          if (option) onChange({ sortBy: option.sortBy, order: option.order });
        }}
        options={SORT_OPTIONS.filter(
          (option) => option.sortBy !== 'relevance' || filters.search,
        ).map((option) => ({ value: option.value, label: t(option.label) }))}
      />

      {showClear && hasActiveFilters(filters) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(CLEARED_FILTERS)}
        >
          <X data-icon="inline-start" />
          {t('Clear filters')}
        </Button>
      )}
    </div>
  );
}
