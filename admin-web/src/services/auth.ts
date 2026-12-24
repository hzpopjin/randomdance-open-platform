import request from '../utils/request';
import type { ApiResponse, LoginResult, AdminUser } from '../types/api';

export function login(data: { username: string; password: string }) {
  return request.post<ApiResponse<LoginResult>>('/identity/login', data);
}

export function register(data: { username: string; password: string; nickname?: string }) {
  return request.post<ApiResponse<LoginResult>>('/identity/register', data);
}

export function guestLogin(credential?: { guest_id: number; guest_secret: string }) {
  return request.post<ApiResponse<LoginResult>>('/identity/guest', credential ?? {});
}

export function logout(token: string) {
  // Capture the old token before the store clears it. Let the POST finish across navigation.
  return fetch('/open/v2/identity/logout', {
    method: 'POST', keepalive: true, credentials: 'omit', redirect: 'error',
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function getProfile() {
  return request.get<ApiResponse<LoginResult['user']>>('/identity/profile');
}

export function updateProfile(data: { nickname?: string; phone?: string; email?: string; currentPassword?: string; password?: string }) {
  return request.patch<ApiResponse<AdminUser>>('/identity/profile', data);
}
