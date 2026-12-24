import request from '../utils/request';
import type { ApiResponse } from '../types/api';
import type { PushDevice, PushDelivery, PushDeliveryCapabilities, PushDeliveryInput } from '../types/push-delivery';

const base = '/admin/push-deliveries';
export const getPushDeliveryCapabilities = () => request.get<ApiResponse<PushDeliveryCapabilities>>(`${base}/capabilities`);
export const getPushRecipients = () => request.get<ApiResponse<{ items: PushDevice[] }>>(`${base}/recipients`);
export const getPushDeliveries = () => request.get<ApiResponse<{ items: PushDelivery[] }>>(base);
export const getPushDelivery = (id: string) => request.get<ApiResponse<PushDelivery>>(`${base}/${id}`);
export const createPushDelivery = (input: PushDeliveryInput) => request.post<ApiResponse<PushDelivery>>(base, input);
export const approvePushDelivery = (id: string, revision: number) => request.post<ApiResponse<PushDelivery>>(`${base}/${id}/approve`, { revision, confirm: true });
export const executePushDelivery = (id: string, revision: number) => request.post<ApiResponse<PushDelivery>>(`${base}/${id}/execute`, { revision });
export const cancelPushDelivery = (id: string, revision: number) => request.post<ApiResponse<PushDelivery>>(`${base}/${id}/cancel`, { revision });
