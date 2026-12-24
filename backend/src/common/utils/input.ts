import { BadRequestException } from '@nestjs/common';

type Fields = Record<string, unknown>;

// Parse JSON without implicit type coercion. Unknown keys are never forwarded to the ORM.
export function fields(value: unknown, allowed: readonly string[]): Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw new BadRequestException('请检查请求字段');
  }
  return value as Fields;
}

export function text(value: unknown, label: string, limit: number, optional = false): string {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > limit ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value)) {
    throw new BadRequestException(`${label}格式不正确，最多 ${limit} 个字符`);
  }
  return value.trim();
}

export function integer(value: unknown, label: string, min = 1, max = 2147483647): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new BadRequestException(`${label}需要 ${min} 至 ${max} 的整数`);
  }
  return value;
}

export function param(value: unknown, label = '编号', max = 2147483647): number {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) throw new BadRequestException(`${label}格式不正确`);
  return integer(Number(value), label, 1, max);
}

export function option<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== 'string' || !options.includes(value as T)) throw new BadRequestException(`${label}无效`);
  return value as T;
}

export function items(value: unknown, label: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(value) || value.length > max || value.length < min) {
    throw new BadRequestException(`${label}需要 ${min} 至 ${max} 项`);
  }
  return value;
}
