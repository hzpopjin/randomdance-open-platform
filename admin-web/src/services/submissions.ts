import request from '../utils/request';
import type { ApiResponse, PaginatedData } from '../types/api';
import type { Category } from '../types/song';
import type { ExportKind, Lineup, LineupRow, Submission, SubmissionDetail, SubmissionStatistics } from '../types/submission';

export function getSubmissions(params: {
  page?: number; page_size?: number; session_id?: number; status?: string; keyword?: string;
}) {
  return request.get<ApiResponse<PaginatedData<Submission>>>('/desk/requests', { params });
}

export const getSubmissionDetail = (id: number) => request.get<ApiResponse<SubmissionDetail>>(`/desk/requests/${id}`);
export const batchReviewSubmissions = (data: { ids: number[]; status: string; review_comment?: string }) =>
  request.post<ApiResponse<{ affected: number }>>('/desk/reviews', data);
export const reviewSubmission = (id: number, data: { status: string; review_comment?: string }) =>
  batchReviewSubmissions({ ids: [id], ...data });
export const batchDeleteSubmissions = (ids: number[]) =>
  request.delete<ApiResponse<{ affected: number }>>('/desk/requests', { data: { ids } });
export const classify = (id: number, entry: number, category: Category) =>
  request.patch(`/desk/requests/${id}/entries/${entry}`, { category });
export const exportSubmissions = (event: number, kind: ExportKind = 'all') =>
  request.get<Blob>(`/desk/events/${event}/workbook`, { params: { kind }, responseType: 'blob', timeout: 60000 });
export const getSubmissionStatistics = (params?: { session_id?: number }) =>
  request.get<ApiResponse<SubmissionStatistics>>('/desk/summary', { params });
export const getLineup = (event: number) => request.get<ApiResponse<Lineup>>(`/desk/events/${event}/lineup`);
export const chooseClip = (event: number, row: LineupRow, choice: string) =>
  request.patch(`/desk/events/${event}/lineup/${row.group}`, { token: row.token, choice });
