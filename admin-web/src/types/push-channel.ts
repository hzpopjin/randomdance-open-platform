export type PushProvider = 'apns_sandbox' | 'apns_production' | 'huawei' | 'oppo' | 'vivo' | 'xiaomi' | 'honor';
export type PushMode = 'disabled' | 'dry_run' | 'live';
export type PushScenario = 'accepted' | 'rejected';
export interface PushProviderCatalog {
  provider: PushProvider;
  label: string;
  platform: 'ios' | 'android';
  fields: string[];
  requiredFields: string[];
  secretFields: string[];
  requiredSecrets: string[];
}
export interface PushChannelConfig {
  provider: PushProvider;
  mode: PushMode;
  revision: number;
  fields: Record<string, string>;
  hasSecrets: Record<string, boolean>;
  configured: boolean;
  live_send_available: boolean;
  updated_at: string | null;
}
export interface PushChannelList {
  providers: PushProviderCatalog[];
  configs: PushChannelConfig[];
  live_send_available: boolean;
}
export interface PushChannelInput {
  revision: number;
  mode: PushMode;
  fields: Record<string, string>;
  secrets?: Record<string, string | null>;
}
export interface PushDryRunInput {
  revision: number;
  scenario: PushScenario;
  idempotencyKey: string;
}
export interface PushChannelLog {
  id: number;
  provider: PushProvider;
  operation: 'config_updated' | 'dry_run';
  status: 'saved_disabled' | 'saved_dry_run' | 'simulated_success' | 'simulated_failure';
  code: string;
  config_revision: number;
  created_at: string;
  simulated: boolean;
}
export interface PushChannelLogs { items: PushChannelLog[]; nextBefore: number | null }
