import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { OptionSelect } from '@/components/ui/option-select';
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage } from '@/lib/api-client';
import { useCreateSubtasks } from '../api/subtask-suggestions';
import { PRIORITY_LABELS, TASK_PRIORITIES } from '../constants';
import type { SubtaskSuggestion, TaskPriority } from '../types';

interface SuggestionsFormProps {
  taskId: number;
  items: SubtaskSuggestion[];
  onDone: () => void;
}

/** The suggestions as an editable draft: the person decides what becomes a task. */
export function SuggestionsForm({
  taskId,
  items,
  onDone,
}: SuggestionsFormProps) {
  const { t } = useTranslation();
  const create = useCreateSubtasks(taskId);
  const [drafts, setDrafts] = useState(() =>
    items.map((item, id) => ({ ...item, id, selected: true })),
  );
  const selected = drafts.filter((draft) => draft.selected);
  const incomplete = selected.some((draft) => draft.name.trim() === '');

  const change = (id: number, patch: Partial<(typeof drafts)[number]>) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === id ? { ...draft, ...patch } : draft,
      ),
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      selected.map(({ name, description, priority }) => ({
        name: name.trim(),
        description: description.trim(),
        priority,
      })),
      { onSuccess: onDone },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <ul className="space-y-3">
        {drafts.map((draft) => {
          const number = draft.id + 1;
          return (
            <li
              key={draft.id}
              className="flex gap-3 rounded-xl p-3 ring-1 ring-border"
            >
              <Checkbox
                className="mt-2.5"
                checked={draft.selected}
                onCheckedChange={(checked) =>
                  change(draft.id, { selected: checked === true })
                }
                aria-label={t('Include suggestion {{number}}', { number })}
              />
              <div className="min-w-0 flex-1 space-y-2">
                <Input
                  value={draft.name}
                  onChange={(event) =>
                    change(draft.id, { name: event.target.value })
                  }
                  aria-label={t('Name of suggestion {{number}}', { number })}
                  aria-invalid={draft.selected && draft.name.trim() === ''}
                  maxLength={200}
                />
                <Textarea
                  value={draft.description}
                  onChange={(event) =>
                    change(draft.id, { description: event.target.value })
                  }
                  aria-label={t('Description of suggestion {{number}}', {
                    number,
                  })}
                  rows={2}
                  maxLength={5000}
                />
                <OptionSelect
                  variant="pill"
                  aria-label={t('Priority of suggestion {{number}}', {
                    number,
                  })}
                  value={draft.priority}
                  options={TASK_PRIORITIES.map((priority) => ({
                    value: priority,
                    label: t(PRIORITY_LABELS[priority]),
                  }))}
                  onValueChange={(value) =>
                    change(draft.id, { priority: value as TaskPriority })
                  }
                />
              </div>
            </li>
          );
        })}
      </ul>
      {create.isError && (
        <p role="alert" className="text-destructive">
          {getErrorMessage(create.error)}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            {t('Cancel')}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={create.isPending || selected.length === 0 || incomplete}
        >
          {create.isPending && <Spinner className="text-current" />}
          {t('Add selected ({{total}})', { total: selected.length })}
        </Button>
      </DialogFooter>
    </form>
  );
}
