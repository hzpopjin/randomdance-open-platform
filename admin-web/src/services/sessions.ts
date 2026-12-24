import request from '../utils/request';
import type { ApiResponse, PaginatedData } from '../types/api';
import type { Session, SessionFormData } from '../types/session';

export function getSessions(params?: { page?: number; page_size?: number }) {
  return request.get<ApiResponse<PaginatedData<Session>>>('/admin/sessions', { params });
}

// Pickers must also reach older events omitted from the first page.
export async function getSessionOptions() {
  const first = await getSessions({ page: 1, page_size: 100 });
  const rows = new Map(first.data.list.map(session => [session.id, session]));
  for (let page = 2; (page - 1) * 100 < first.data.total; page++) {
    const response = await getSessions({ page, page_size: 100 });
    if (!response.data.list.length) break;
    for (const session of response.data.list) rows.set(session.id, session);
  }
  return { ...first, data: { ...first.data, list: [...rows.values()], total: rows.size } };
}

export function createSession(data: SessionFormData) {
  return request.post<ApiResponse<Session>>('/admin/sessions', data);
}

export function updateSession(id: number, data: Partial<SessionFormData>) {
  return request.put<ApiResponse<Session>>(`/admin/sessions/${id}`, data);
}

export function deleteSession(id: number) {
  return request.delete<ApiResponse<Pick<Session, 'id' | 'name'>>>(`/admin/sessions/${id}`);
}

export function cancelSession(id: number) {
  return request.put<ApiResponse<Session>>(`/admin/sessions/${id}/cancel`);
}

export function restoreSession(id: number) {
  return request.put<ApiResponse<Session>>(`/admin/sessions/${id}/restore`);
}
