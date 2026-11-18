import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { Page } from '@/types/api';
import type { Task, TaskDetails, TaskInput, TaskUpdate } from '../types';
import { applyDrop, type DropTarget } from '../utils/board';
import { tasksKeys } from './tasks-keys';

export function useCreateTask(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskInput) =>
      apiClient.post<TaskDetails>(`/projects/${projectId}/tasks`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}

/** Adds a subtask to a task: just a name, the rest takes the defaults. */
export function useCreateSubtask(projectId: number, parentId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiClient.post<TaskDetails>(`/projects/${projectId}/tasks`, {
        name,
        parentId,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}

/**
 * Updates any subset of the fields (the status select sends only `{ version, status }`).
 * It refetches on failure too: after a 409 the screen must show the version that won.
 */
export function useUpdateTask(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskUpdate) =>
      apiClient.patch<TaskDetails>(`/tasks/${id}`, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}

export function useDeleteTask(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.delete(`/tasks/${id}`),
    onSuccess: () => {
      // The task is gone: drop its detail instead of refetching a 404.
      queryClient.removeQueries({ queryKey: tasksKeys.detail(id) });
      return queryClient.invalidateQueries({ queryKey: tasksKeys.lists() });
    },
  });
}

/**
 * Drops a card at a place on the board (a column and the card it follows). The card jumps at once and goes back
 * if the API refuses, because waiting for the answer makes dragging feel broken.
 */
export function useMoveTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      target,
      version,
    }: {
      id: number;
      target: DropTarget;
      version: number;
    }) =>
      apiClient.post<TaskDetails>(`/tasks/${id}/move`, {
        version,
        status: target.status,
        afterId: target.afterId,
      }),
    onMutate: async ({ id, target }) => {
      await queryClient.cancelQueries({ queryKey: tasksKeys.lists() });
      const snapshots = queryClient.getQueriesData<Page<Task>>({
        queryKey: tasksKeys.lists(),
      });
      queryClient.setQueriesData<Page<Task>>(
        { queryKey: tasksKeys.lists() },
        (page) =>
          page && {
            ...page,
            items: applyDrop(page.items, id, target),
          },
      );
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      context?.snapshots.forEach(([key, data]) =>
        queryClient.setQueryData(key, data),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
  });
}
