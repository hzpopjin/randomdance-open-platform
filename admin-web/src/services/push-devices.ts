import request from '../utils/request';
import type { ApiResponse } from '../types/api';
import type { PushDevice, PushEnrollmentChannel, PushEnrollmentInput } from '../types/push-delivery';

const base = '/push-devices';
export const getPushDevices = () => request.get<ApiResponse<{ items: PushDevice[] }>>(base);
export const getPushEnrollmentChannels = (organizerId: number) => request.get<ApiResponse<{ items: PushEnrollmentChannel[]; liveEnabled: boolean }>>(`${base}/channels`, { params: { organizerId } });
export const enrollPushDevice = (input: PushEnrollmentInput) => request.post<ApiResponse<PushDevice>>(base, input);
export const confirmPushDevice = (id: string, input: { challengeId: string; code: string }) => request.post<ApiResponse<PushDevice>>(`${base}/${id}/confirm`, input);
export const withdrawPushDevice = (id: string, revision: number) => request.post<ApiResponse<PushDevice>>(`${base}/${id}/withdraw`, { revision });
