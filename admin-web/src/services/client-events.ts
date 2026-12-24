import request from '../utils/request';
import type { ApiResponse, PaginatedData } from '../types/api';

export interface ClientEvent {
  id: number;
  event_id: string;
  event_type: string;
  platform: string;
  result: 'ok' | 'cancel' | 'error';
  auth_user_id: number;
  received_at: string;
}

export function getClientEvents(params?: { page?: number; page_size?: number; event_type?: string; keyword?: string }) {
  return request.get<ApiResponse<PaginatedData<ClientEvent>>>('/admin/client-events', { params });
}

export function deleteClientEvent(id: number) {
  return request.delete<ApiResponse<{ id: number }>>(`/admin/client-events/${id}`);
}

export function batchDeleteClientEvents(ids: number[]) {
  return request.delete<ApiResponse<{ affected: number }>>('/admin/client-events/batch', { data: { ids } });
}
