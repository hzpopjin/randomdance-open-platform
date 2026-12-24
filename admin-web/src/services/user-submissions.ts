import request from '../utils/request';
import type { ApiResponse, PaginatedData } from '../types/api';
import type { Entry, Submission, SubmissionDetail } from '../types/submission';

export function submitSubmission(data: { eventId: number; entries: Entry[] }) {
  return request.post<ApiResponse<{ id: number }>>('/requests', data);
}

export function getMySubmissions(params?: { page?: number; page_size?: number }) {
  return request.get<ApiResponse<PaginatedData<Submission>>>('/requests', { params });
}

export function getSubmissionDetail(id: number) {
  return request.get<ApiResponse<SubmissionDetail>>(`/requests/${id}`);
}
