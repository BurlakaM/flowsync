import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { NewSubtask, AiStatus, SubtaskSuggestions, Task } from '../types';
import { tasksKeys } from './tasks-keys';

/**
 * Whether the server has a language model configured. It only changes when the server is restarted,
 * so one answer per page load is enough.
 */
export function useAiStatus() {
  return useQuery({
    queryKey: ['ai', 'status'],
    queryFn: () => apiClient.get<AiStatus>('/ai/status'),
    staleTime: Infinity,
  });
}

/** Asks the model for ideas. Nothing is saved, so there is no cache to refresh. */
export function useSuggestSubtasks(taskId: number) {
  return useMutation({
    mutationFn: () =>
      apiClient.post<SubtaskSuggestions>(
        `/tasks/${taskId}/subtask-suggestions`,
      ),
  });
}

/** Saves the subtasks a person has chosen, all of them or none. */
export function useCreateSubtasks(taskId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (items: NewSubtask[]) =>
      apiClient.post<Task[]>(`/tasks/${taskId}/subtasks`, { items }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}
