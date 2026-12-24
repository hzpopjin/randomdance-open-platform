import request from '../utils/request';
import type { ApiResponse, PaginatedData } from '../types/api';
import type { CatalogQuery, ImportPreview, ImportResult, SheetRow, ManagedTrack, Track, TrackDraft } from '../types/song';

const studio = '/studio/tracks';

export const browse = (params: CatalogQuery) => request.get<ApiResponse<PaginatedData<Track>>>('/catalog/tracks', { params });
export const getArtists = () => request.get<ApiResponse<string[]>>('/catalog/artists');
export const library = (params: CatalogQuery) => request.get<ApiResponse<PaginatedData<ManagedTrack>>>(studio, { params });
export const createSong = (data: TrackDraft) => request.post<ApiResponse<{ id: number; version: number }>>(studio, data);
export const updateSong = (track: ManagedTrack, data: TrackDraft) =>
  request.put(`${studio}/${track.id}`, { ...data, version: track.version });
export const archiveSong = (track: ManagedTrack) =>
  request.patch(`${studio}/${track.id}/visibility`, { archived: !track.archived, version: track.version });
export const updateAliases = (track: ManagedTrack, scope: 'artist' | 'topic', aliases: string[]) =>
  request.put(`${studio}/${track.id}/terms`, {
    scope, aliases, trackVersion: track.version, version: (scope === 'artist' ? track.artistGroup : track.topicGroup).version,
  });
export const compareRows = (rows: TrackDraft[]) =>
  request.post<ApiResponse<ImportPreview>>(studio + '/import', { rows });
export const commitRows = (rows: TrackDraft[], confirm: string) =>
  request.post<ApiResponse<ImportResult>>(studio + '/import', { rows, confirm });
export async function downloadCatalog(kind: 'blank' | 'active') {
  const blob = await request.get<Blob>(studio + '/sheet', { params: { kind }, responseType: 'blob', timeout: 60000 });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = kind === 'blank' ? '曲库模板.xlsx' : '可选曲库.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export async function readSheet(file: File) {
  const body = new FormData();
  body.append('file', file);
  return request.post<ApiResponse<{ rows: SheetRow[] }>>(studio + '/sheet', body, { timeout: 30000 });
}
export function uploadAudio(id: number, version: number, key: string, file: File) {
  const body = new FormData();
  body.append('version', String(version));
  body.append('file', file);
  return request.put<ApiResponse<{ version: number }>>(`${studio}/${id}/audio/${encodeURIComponent(key)}`, body, { timeout: 120000 });
}
export const previewAudio = (id: number, key: string, signal: AbortSignal) =>
  request.get<Blob>(`/catalog/tracks/${id}/audio/${encodeURIComponent(key)}`, { signal, responseType: 'blob', timeout: 60000 });
