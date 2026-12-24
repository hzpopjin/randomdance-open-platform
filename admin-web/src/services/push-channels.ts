import request from '../utils/request';
import type { ApiResponse } from '../types/api';
import type { PushProvider, PushChannelList, PushChannelConfig, PushChannelInput, PushDryRunInput, PushChannelLog, PushChannelLogs } from '../types/push-channel';

const base = '/admin/push-channels';
export const getPushChannels = () => request.get<ApiResponse<PushChannelList>>(base);
export const updatePushChannel = (provider: PushProvider, data: PushChannelInput) =>
  request.put<ApiResponse<PushChannelConfig>>(`${base}/${provider}`, data);
export const dryRunPushChannel = (provider: PushProvider, data: PushDryRunInput) =>
  request.post<ApiResponse<PushChannelLog>>(`${base}/${provider}/dry-run`, data);
export const getPushChannelLogs = (before?: number) =>
  request.get<ApiResponse<PushChannelLogs>>(`${base}/logs`, before === undefined ? undefined : { params: { before } });
