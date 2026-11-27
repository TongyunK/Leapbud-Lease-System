import type { ScheduledJobRecord, ScheduledJobRecurrence } from '@/types/scheduled-job'
import { formatDateTime } from '@/utils/format'
import { parseRecurrenceConfig } from '@/utils/scheduledJobRecurrence'

type TranslateFn = (key: string, values?: Record<string, unknown>) => string

/** 列表／卡片用的执行周期文案（与定时任务页一致） */
export function scheduledJobCycleLabel(row: ScheduledJobRecord, t: TranslateFn): string {
  if (row.scheduleKind === 'once') {
    return row.onceAt ? formatDateTime(row.onceAt) : '—'
  }
  const detail = cycleDetail(row.recurrence, row.recurrenceConfig, t)
  const base = t('scheduledJob.cycleAt', {
    recurrence: t(`scheduledJob.recurrence.${row.recurrence as ScheduledJobRecurrence}`),
    time: row.runTime || '—',
  })
  return detail ? `${base}（${detail}）` : base
}

function cycleDetail(recurrence: string, rawCfg: string, t: TranslateFn): string {
  const cfg = parseRecurrenceConfig(rawCfg)
  const weekdayLabel = (d: number) => t(`scheduledJob.weekdays.${d}`)
  const weekOrdinalLabel = (w: number) => t(`scheduledJob.weekOrdinal.${String(w)}`)
  switch (recurrence) {
    case 'weekly': {
      const days = (cfg.weekdays || []).map(Number).sort((a, b) => a - b)
      if (!days.length) return ''
      return days.map(weekdayLabel).join('、')
    }
    case 'monthly_days': {
      const days = (cfg.days || []).map(Number).sort((a, b) => a - b)
      if (!days.length) return ''
      return days.map((d) => t('scheduledJob.monthDay', { d })).join('、')
    }
    case 'monthly_weekday':
      return `${weekOrdinalLabel(Number(cfg.week ?? 1))}${weekdayLabel(Number(cfg.weekday ?? 1))}`
    case 'yearly': {
      const m = Number(cfg.month) || 1
      const d = Number(cfg.day) || 1
      return t('scheduledJob.yearlyDate', { m, d })
    }
    default:
      return ''
  }
}
