import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** 把关联计数拼成「合約 2 筆、發票 1 筆」 */
export function countDeleteBlockParts(
  items: Array<{ count: number; label: string }>,
): string[] {
  return items
    .filter((item) => item.count > 0)
    .map((item) => `${item.label} ${item.count} 筆`);
}

/** 有关联则返回「某某「编号」仍有…，無法刪除」 */
export function blockedDeleteMessage(
  kind: string,
  code: string,
  parts: string[],
): string | null {
  const detail = parts.filter(Boolean).join('、');
  if (!detail) return null;
  return `${kind}「${code}」仍有${detail}，無法刪除`;
}

export function prismaFkHint(e: Prisma.PrismaClientKnownRequestError): string {
  const meta = e.meta as { field_name?: string; constraint?: string } | undefined;
  return String(meta?.field_name || meta?.constraint || e.message || '').toLowerCase();
}

/** 将 Prisma 删除约束错误转成业务冲突；notFound 用于 P2025 */
export function rethrowDeleteConstraint(
  e: unknown,
  conflictMessage: string,
  notFoundMessage?: string,
): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2025' && notFoundMessage) {
      throw new NotFoundException(notFoundMessage);
    }
    if (e.code === 'P2003' || e.code === 'P2014') {
      throw new ConflictException(conflictMessage);
    }
  }
  throw e;
}
