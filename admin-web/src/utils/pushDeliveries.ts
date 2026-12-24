import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import type { PushDelivery, PushDevice, VivoDeliveryTemplate } from '../types/push-delivery';
import { createPushRequestGate } from './pushChannels';

export interface PushIdentity { id: number; token: string; role: string | number }
export function usePushBoundary(identity: PushIdentity) {
  const [gate] = useState(createPushRequestGate);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; gate.invalidate(); };
  }, [gate]);
  const current = useCallback((ticket: number) => {
    const auth = useAuthStore.getState();
    return active.current && gate.current(ticket) && auth.token === identity.token && auth.user?.id === identity.id
      && auth.user?.role === identity.role && !auth.isGuest && auth.user?.status !== 0;
  }, [gate, identity.id, identity.token, identity.role]);
  return { gate, current };
}
export const deliveryStatusLabels: Record<string, string> = {
  draft: '待预览确认', approved: '已批准（待执行）', claimed: '已领取执行，勿重试', simulated: '本地模拟完成（未发送）',
  provider_accepted: '厂商已接受（不代表送达）', provider_rejected: '厂商已拒绝', delivery_unknown: '发送结果未知，勿重试',
  blocked: '已阻止', canceled: '已取消',
};
export function liveRecipientReady(device?: PushDevice): boolean {
  return !!device && device.consentStatus === 'active' && device.verified;
}
export function approvalRemaining(delivery: PushDelivery, now = Date.now()): number {
  const expiry = delivery.approvalExpiresAt ? Date.parse(delivery.approvalExpiresAt) : NaN;
  return Number.isFinite(expiry) ? Math.max(0, Math.ceil((expiry - now) / 1000)) : 0;
}
export function canExecuteDelivery(delivery: PushDelivery, liveEnabled: boolean, now = Date.now()): boolean {
  return delivery.status === 'approved' && approvalRemaining(delivery, now) > 0 && (delivery.mode === 'dry_run' || liveEnabled);
}
export function parseVivoTemplate(templateId: string, input: string): VivoDeliveryTemplate {
  if (!templateId.trim()) throw new Error('请先配置已审核的 vivo 服务消息模板 ID');
  let value: unknown;
  try { value = JSON.parse(input); } catch { throw new Error('模板变量必须是 JSON 对象'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 32) throw new Error('模板变量必须是最多 32 项的 JSON 对象');
  const entries = Object.entries(value);
  if (entries.some(([key, val]) => !/^keywords[1-9][0-9]{0,2}$/.test(key) || typeof val !== 'string' || new TextEncoder().encode(val).length > 1024)) throw new Error('模板变量键须为 keywords1 至 keywords999，值须为不超过 1024 UTF-8 字节的字符串');
  return { templateId, templateParams: Object.fromEntries(entries) as Record<string, string> };
}
export const deliveryUncertainMessage = '操作结果未确认。请重新加载记录核对状态，勿再次新建或发送同一通知；已领取或结果未知的记录不能重试。';
