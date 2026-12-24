import axios, { AxiosHeaders } from 'axios';
import type { AxiosInstance, AxiosRequestConfig } from 'axios';

// 响应拦截器会返回 response.data，而不是 AxiosResponse。显式描述这一契约，
// 避免所有 service 的 ApiResponse<T> 被 TypeScript 误包成 AxiosResponse<ApiResponse<T>>。
interface ApiClient extends Omit<AxiosInstance, 'get' | 'post' | 'put' | 'patch' | 'delete'> {
  get<T = unknown>(url: string, config?: AxiosRequestConfig): Promise<T>;
  post<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T>;
  put<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T>;
  patch<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T>;
  delete<T = unknown>(url: string, config?: AxiosRequestConfig): Promise<T>;
}

const request = axios.create({
  baseURL: '/open/v2',
  allowAbsoluteUrls: false,
  timeout: 15000,
}) as ApiClient;

request.interceptors.request.use((config) => {
  const token = localStorage.getItem('rd_open_token_v2');
  if (token && !/^\/identity\/(login|register|guest)$/.test(config.url || '')) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Only the bearer sent by this request can invalidate the current session.
// A response may arrive after logout or after another login has succeeded.
function isCurrentSessionRequest(config?: AxiosRequestConfig): boolean {
  const currentToken = localStorage.getItem('rd_open_token_v2');
  const authorization = AxiosHeaders.from(config?.headers).get('Authorization');
  return !!currentToken && authorization === `Bearer ${currentToken}`;
}

request.interceptors.response.use(
  (response) => {
    const { code, message: msg } = response.data;
    if (code !== 0 && code !== undefined) {
      if (code === 10002) {
        if (isCurrentSessionRequest(response.config)) localStorage.removeItem('rd_open_token_v2');
        return Promise.reject(new Error('登录已过期'));
      }
      return Promise.reject(new Error(msg || '请求失败'));
    }
    return response.data;
  },
  async (error) => {
    if (error.response?.status === 401 && !/^\/identity\/(login|register|guest)$/.test(error.config?.url || '')) {
      if (isCurrentSessionRequest(error.config)) {
        localStorage.removeItem('rd_open_token_v2');
        window.location.href = '/login';
      }
      return Promise.reject(new Error('登录已过期'));
    }
    let data = error.response?.data;
    if (typeof Blob !== 'undefined' && data instanceof Blob && data.type.includes('json') && data.size < 65536) {
      try { data = JSON.parse(await data.text()); } catch { /* use the transport message */ }
    }
    const errorMsg = data?.message || error.message || '请求失败';
    return Promise.reject(new Error(errorMsg));
  }
);

export default request;
