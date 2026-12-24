import type { PushProvider } from './push-channel';

export interface PushDevice {
  id: string;
  organizerId: number;
  userId: number;
  provider: PushProvider;
  appIdentifier: string;
  consentStatus: 'pending' | 'active' | 'withdrawn';
  verified: boolean;
  revision: number;
  challenge?: { id: string; state: string; mode: 'live' | 'dry_run'; expiresAt: string; attemptsRemaining: number };
  createdAt: string;
}
export interface PushEnrollmentChannel {
  provider: PushProvider;
  appIdentifier: string;
  configured: boolean;
  verificationReady: boolean;
}
export interface PushEnrollmentInput {
  organizerId: number;
  provider: PushProvider;
  appIdentifier: string;
  deviceToken: string;
  consent: true;
  idempotencyKey: string;
}
export interface PushDeliveryCapabilities {
  liveEnabled: boolean;
  policy: 'single_device_service_only';
  approvalTtlSeconds: number;
}
export interface VivoDeliveryTemplate { templateId: string; templateParams: Record<string, string> }
export type PushDeliveryStatus = 'draft' | 'approved' | 'claimed' | 'simulated' | 'provider_accepted' | 'provider_rejected' | 'delivery_unknown' | 'blocked' | 'canceled';
export interface PushDelivery {
  id: string;
  deviceId: string;
  userId: number;
  provider: PushProvider;
  mode: 'dry_run' | 'live';
  status: PushDeliveryStatus;
  revision: number;
  configRevision: number;
  deviceRevision: number;
  createdAt: string;
  approvedAt?: string | null;
  approvalExpiresAt?: string | null;
  claimedAt?: string | null;
  finishedAt?: string | null;
  resultCode?: string | null;
  simulated: boolean;
  title?: string;
  body?: string;
  vivoTemplate?: VivoDeliveryTemplate;
}
export interface PushDeliveryInput {
  deviceId: string;
  configRevision: number;
  deviceRevision: number;
  title: string;
  body: string;
  mode: 'dry_run' | 'live';
  idempotencyKey: string;
  vivoTemplate?: VivoDeliveryTemplate;
}
