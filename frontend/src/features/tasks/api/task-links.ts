import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { TaskLink, TaskLinkType } from '../types';
import { tasksKeys } from './tasks-keys';

export const useTaskLinks = (taskId: number) =>
  useQuery({
    queryKey: tasksKeys.links(taskId),
    queryFn: () => apiClient.get<TaskLink[]>(`/tasks/${taskId}/links`),
  });

/** What a person picks when linking: "blocked by" is "blocks" seen from the other task. */
export type LinkKind = TaskLinkType | 'BLOCKED_BY';

/**
 * Links the task of the page to another one. The API knows one direction per link ("A blocks B"), so
 * "this task is blocked by B" is sent as "B blocks this task".
 */
export function useCreateLink(taskId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ otherId, kind }: { otherId: number; kind: LinkKind }) =>
      kind === 'BLOCKED_BY'
        ? apiClient.post<TaskLink>(`/tasks/${otherId}/links`, {
            toTaskId: taskId,
            type: 'BLOCKS',
          })
        : apiClient.post<TaskLink>(`/tasks/${taskId}/links`, {
            toTaskId: otherId,
            type: kind,
          }),
    // A link changes the "blocked" mark of tasks on every screen, so all task data is refreshed.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}

export function useDeleteLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (linkId: number) => apiClient.delete(`/links/${linkId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}
