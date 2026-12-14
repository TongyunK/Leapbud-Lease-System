/**
 * 定时任务结果摘要：结构化 JSON，供前端按语言渲染。
 * 旧日志为「；」分隔中文纯文本，前端仍兼容。
 */

export type ScheduledJobResultPart =
  | { k: 'rentCreated'; n: number }
  | { k: 'rentCreateFailed'; n: number }
  | { k: 'rentBlockedSigning'; n: number }
  | { k: 'monthlyWa'; n: number }
  | { k: 'waFailed'; n: number }
  | { k: 'notifySkipped'; n: number }
  | { k: 'paymentReminders'; n: number }
  | { k: 'finalDueReminders'; n: number }
  | { k: 'lateFeeInvoices'; n: number }
  | { k: 'lateFeeWa'; n: number }
  | { k: 'lateFeeEmail'; n: number }
  | { k: 'failed'; n: number }
  | { k: 'failReasons'; text: string }
  | { k: 'skipReasons'; text: string }
  | { k: 'eventOnly'; text: string }

export type ScheduledJobResultPayload = {
  v: 1
  parts: ScheduledJobResultPart[]
}

export function encodeScheduledJobResultMessage(parts: ScheduledJobResultPart[]): string {
  const payload: ScheduledJobResultPayload = { v: 1, parts }
  return JSON.stringify(payload).slice(0, 2000)
}
