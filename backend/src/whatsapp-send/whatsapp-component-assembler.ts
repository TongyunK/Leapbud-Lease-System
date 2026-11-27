import { BadRequestException } from '@nestjs/common'
import type { WhatsappParamRecipe } from './whatsapp-param-recipe'

/** 业务上下文：字段键 → 字符串值（URL／文案） */
export type WhatsappSendContext = Record<string, string | null | undefined>

export type YCloudTemplateComponent =
  | {
      type: 'body'
      parameters: Array<{ type: 'text'; text: string }>
    }
  | {
      type: 'header'
      parameters: Array<
        | { type: 'document'; document: { link: string; filename?: string } }
        | { type: 'image'; image: { link: string } }
      >
    }

/** body 文本字段空值兜底（避免测发／边界日直接缺参失败） */
const BODY_TEXT_FALLBACK: Record<string, string> = {
  daynum: '今',
  daysLate: '0',
  lateFeeAmount: '0',
}

function req(ctx: WhatsappSendContext, key: string, kind: string): string {
  const v = String(ctx[key] ?? '').trim()
  if (v) return v
  if (kind === 'body' && BODY_TEXT_FALLBACK[key] != null) {
    return BODY_TEXT_FALLBACK[key]
  }
  throw new BadRequestException(`发送上下文缺少${kind}字段：${key}`)
}

/** 按模板配方从业务上下文组装 YCloud template.components */
export function assembleWhatsappTemplateComponents(
  recipe: WhatsappParamRecipe,
  ctx: WhatsappSendContext,
): YCloudTemplateComponent[] {
  const components: YCloudTemplateComponent[] = []

  if (recipe.body.length) {
    components.push({
      type: 'body',
      parameters: recipe.body.map((key) => ({
        type: 'text' as const,
        text: req(ctx, key, 'body'),
      })),
    })
  }

  if (recipe.header) {
    const link = req(ctx, recipe.header.field, 'header')
    if (recipe.header.type === 'document') {
      const filename = String(ctx.documentFileName ?? '').trim() || undefined
      components.push({
        type: 'header',
        parameters: [
          {
            type: 'document',
            document: filename ? { link, filename } : { link },
          },
        ],
      })
    } else {
      components.push({
        type: 'header',
        parameters: [{ type: 'image', image: { link } }],
      })
    }
  }

  return components
}
