import request from '../utils/request';
import type { ApiResponse } from '../types/api';

export const themes = {
  ocean: { name: '海蓝', color: '#0969d8' },
  iris: { name: '鸢尾紫', color: '#7142c6' },
  forest: { name: '松绿', color: '#087966' },
};
export type Theme = keyof typeof themes;
export const appearanceKey = ['appearance'] as const;
export async function getAppearance(): Promise<Theme> {
  const { data } = await request.get<ApiResponse<{ theme: Theme }>>('/appearance');
  return Object.hasOwn(themes, data.theme) ? data.theme : 'ocean';
}
export const setAppearance = (theme: Theme) => request.put<ApiResponse<{ theme: Theme }>>('/studio/appearance', { theme });
