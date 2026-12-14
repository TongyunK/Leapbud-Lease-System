/**
 * 收据 changeLog 行格式化（展示用；库内仍存机器可读 `#rcp|…`）。
 *
 * - #rcp|payment_cycle_rebind|stamp|fromCode->toCode:amt,toCode2:amt2|reason
 * - #rcp|payment_cycle_deposit_rebind|stamp|fromCode->toCode:amt,...|reason
 */

import {
  formatBookingDepositChangeLogLine,
  type ChangeLogTranslate,
  type ChangeLogRefMaps,
} from '@/utils/bookingDepositChangeLog'

function moneyText(raw: string) {
  const n = Number(String(raw).replace(/,/g, ''))
  if (!Number.isFinite(n)) return raw
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

type RebindTarget = { invoiceCode: string; amount: string; amountNum: number }

export type ReceiptChangeLogRebindRow = {
  kind: 'payment_cycle_rebind' | 'payment_cycle_deposit_rebind'
  stamp: string
  fromCode: string
  targets: RebindTarget[]
  reason: string
}

/** 表格行：一次换绑可拆成多行（每个新票一行） */
export type ReceiptChangeLogRebindTableRow = {
  key: string
  stamp: string
  kind: ReceiptChangeLogRebindRow['kind']
  fromCode: string
  toCode: string
  amount: string
  reason: string
}

function parseRebindMapping(raw: string): {
  fromCode: string
  targets: RebindTarget[]
} | null {
  const map = (raw || '').trim()
  if (!map || !map.includes('->')) return null
  const [fromRaw, toRaw = ''] = map.split('->')
  const fromCode = (fromRaw || '').trim()
  if (!fromCode) return null
  const targets: RebindTarget[] = []
  for (const piece of toRaw.split(',')) {
    const p = piece.trim()
    if (!p) continue
    const colon = p.lastIndexOf(':')
    if (colon <= 0) {
      targets.push({ invoiceCode: p, amount: '', amountNum: 0 })
      continue
    }
    const invoiceCode = p.slice(0, colon).trim()
    const amountRaw = p.slice(colon + 1).trim()
    const amountNum = Number(String(amountRaw).replace(/,/g, ''))
    const amount = moneyText(amountRaw)
    if (invoiceCode) {
      targets.push({
        invoiceCode,
        amount,
        amountNum: Number.isFinite(amountNum) ? amountNum : 0,
      })
    }
  }
  return { fromCode, targets }
}

export function parseReceiptChangeLogRebindRows(
  changeLog?: string | null,
): ReceiptChangeLogRebindRow[] {
  const text = (changeLog || '').trim()
  if (!text) return []
  const out: ReceiptChangeLogRebindRow[] = []
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('#rcp|')) continue
    const parts = raw.split('|')
    const kind = parts[1] || ''
    if (kind !== 'payment_cycle_rebind' && kind !== 'payment_cycle_deposit_rebind') {
      continue
    }
    const mapping = parseRebindMapping(parts[3] || '')
    if (!mapping) continue
    out.push({
      kind,
      stamp: parts[2] || '',
      fromCode: mapping.fromCode,
      targets: mapping.targets,
      reason: parts.slice(4).join('|').trim(),
    })
  }
  return out
}

export function flattenReceiptChangeLogRebindTableRows(
  changeLog?: string | null,
): ReceiptChangeLogRebindTableRow[] {
  const events = parseReceiptChangeLogRebindRows(changeLog)
  const rows: ReceiptChangeLogRebindTableRow[] = []
  events.forEach((ev, ei) => {
    const targets = ev.targets.length
      ? ev.targets
      : [{ invoiceCode: '—', amount: '', amountNum: 0 }]
    targets.forEach((tg, ti) => {
      rows.push({
        key: `${ei}-${ti}`,
        stamp: ev.stamp,
        kind: ev.kind,
        fromCode: ev.fromCode,
        toCode: tg.invoiceCode,
        amount: tg.amount || '—',
        reason: ev.reason || '—',
      })
    })
  })
  return rows
}

/** 非换绑结构化行（仍走文本格式化） */
export function receiptChangeLogNonRebindRaw(
  changeLog?: string | null,
): string {
  const text = (changeLog || '').trim()
  if (!text) return ''
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((raw) => {
      if (!raw) return false
      if (!raw.startsWith('#rcp|')) return true
      const kind = raw.split('|')[1] || ''
      return kind !== 'payment_cycle_rebind' && kind !== 'payment_cycle_deposit_rebind'
    })
    .join('\n')
}

function formatTargets(targets: RebindTarget[], t: ChangeLogTranslate): string {
  if (!targets.length) return '—'
  return targets
    .map((x) =>
      x.amount
        ? t('receipt.changeLog.rebindTarget', {
            invoice: x.invoiceCode,
            amount: x.amount,
          })
        : x.invoiceCode,
    )
    .join(t('receipt.changeLog.rebindTargetSep'))
}

export function formatReceiptChangeLogLine(
  line: string,
  t: ChangeLogTranslate,
): string {
  const raw = (line || '').trim()
  if (!raw) return ''
  if (!raw.startsWith('#rcp|')) return raw

  const parts = raw.split('|')
  const kind = parts[1] || ''
  const stamp = parts[2] || ''
  const mapping = parseRebindMapping(parts[3] || '')
  const reason = parts.slice(4).join('|').trim()

  if (
    (kind === 'payment_cycle_rebind' || kind === 'payment_cycle_deposit_rebind') &&
    mapping
  ) {
    const key =
      kind === 'payment_cycle_deposit_rebind'
        ? 'receipt.changeLog.paymentCycleDepositRebind'
        : 'receipt.changeLog.paymentCycleRebind'
    return t(key, {
      stamp,
      from: mapping.fromCode,
      targets: formatTargets(mapping.targets, t),
      reason: reason || '—',
    })
  }

  return raw
}

/** 综合收据修改记录：`#rcp` / `#bd` / 原文 */
export function formatReceiptChangeLog(
  changeLog: string | null | undefined,
  t: ChangeLogTranslate,
  refs?: ChangeLogRefMaps,
): string {
  const text = (changeLog || '').trim()
  if (!text) return ''
  return text
    .split(/\r?\n/)
    .map((line) => {
      const raw = line.trim()
      if (!raw) return ''
      if (raw.startsWith('#rcp|')) return formatReceiptChangeLogLine(raw, t)
      if (raw.startsWith('#bd|')) return formatBookingDepositChangeLogLine(raw, t, refs)
      return raw
    })
    .filter(Boolean)
    .join('\n')
}

/** 从 `#rcp|payment_cycle_*` 行抽出发票编号（供详情链接解析） */
export function extractInvoiceCodesFromReceiptChangeLog(
  changeLog?: string | null,
): string[] {
  const text = (changeLog || '').trim()
  if (!text) return []
  const out: string[] = []
  const seen = new Set<string>()
  const push = (code?: string) => {
    const c = (code || '').trim()
    if (!c || seen.has(c)) return
    seen.add(c)
    out.push(c)
  }
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('#rcp|')) continue
    const parts = raw.split('|')
    const kind = parts[1] || ''
    if (kind !== 'payment_cycle_rebind' && kind !== 'payment_cycle_deposit_rebind') {
      continue
    }
    const mapping = parseRebindMapping(parts[3] || '')
    if (!mapping) continue
    push(mapping.fromCode)
    for (const t of mapping.targets) push(t.invoiceCode)
  }
  return out
}
