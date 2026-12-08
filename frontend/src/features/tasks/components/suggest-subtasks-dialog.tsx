import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { getErrorMessage } from '@/lib/api-client';
import { useSuggestSubtasks } from '../api/subtask-suggestions';
import { SuggestionsForm } from './suggestions-form';

interface SuggestSubtasksDialogProps {
  taskId: number;
  /** Who receives the task text; shown to the person before anything is sent. */
  provider: string;
}

export function SuggestSubtasksDialog({
  taskId,
  provider,
}: SuggestSubtasksDialogProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Sparkles data-icon="inline-start" />
          {t('Suggest subtasks')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Suggest subtasks')}</DialogTitle>
          <DialogDescription>
            {t(
              'The name, description and subtasks of this task, and names of similar tasks in the project, are sent to {{provider}}. Nothing is saved until you add it.',
              { provider },
            )}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while the dialog is open, so every opening starts from scratch. */}
        <Suggestions taskId={taskId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Suggestions({
  taskId,
  onDone,
}: {
  taskId: number;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const suggest = useSuggestSubtasks(taskId);

  if (suggest.isPending) {
    return (
      <p role="status" className="flex items-center gap-2">
        <Spinner />
        {t('Thinking… this can take up to a minute.')}
      </p>
    );
  }

  const items = suggest.data?.items;
  if (items && items.length > 0) {
    return <SuggestionsForm taskId={taskId} items={items} onDone={onDone} />;
  }

  return (
    <>
      {suggest.isError && (
        <p role="alert" className="text-destructive">
          {getErrorMessage(suggest.error)}
        </p>
      )}
      {items && (
        <p role="status" className="text-muted-foreground">
          {t(
            'No new subtasks to suggest. Add more detail to the description and try again.',
          )}
        </p>
      )}
      <DialogFooter>
        <Button type="button" onClick={() => suggest.mutate()}>
          {suggest.isError || items ? t('Try again') : t('Generate')}
        </Button>
      </DialogFooter>
    </>
  );
}
