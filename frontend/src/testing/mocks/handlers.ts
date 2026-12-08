import { http, HttpResponse } from 'msw';
import type { RequestHandler } from 'msw';

/**
 * Handlers shared by all tests. Tests add their own with `server.use(...)`; unhandled requests fail.
 * By default there is no session cookie: refreshing is refused, and logging out always succeeds.
 */
export const handlers: RequestHandler[] = [
  http.post(
    '*/api/auth/refresh',
    () => new HttpResponse(null, { status: 401 }),
  ),
  http.post('*/api/auth/logout', () => new HttpResponse(null, { status: 204 })),
  // Every signed-in page shows the bell, so it needs an answer in every test; tests override it.
  http.get('*/api/notifications/unread-count', () =>
    HttpResponse.json({ count: 0 }),
  ),
  // No language model by default, as on a server without a key; the AI tests turn it on.
  http.get('*/api/ai/status', () =>
    HttpResponse.json({ enabled: false, provider: null }),
  ),
];
