import type { Component } from 'vue'
import {
  OfficeBuilding,
  Grid,
  Menu as MenuIcon,
  Setting,
  User,
  UserFilled,
  SetUp,
  CollectionTag,
  Promotion,
  Avatar,
  Document,
  Calendar,
  Notebook,
  DocumentDelete,
  Ticket,
  Tickets,
  Wallet,
  Coin,
  Money,
  Timer,
} from '@element-plus/icons-vue'
import DoorIcon from '@/components/icons/DoorIcon.vue'
import NumberIcon from '@/components/icons/NumberIcon.vue'
import WhatsappIcon from '@/components/icons/WhatsappIcon.vue'

const ICON_MAP: Record<string, Component> = {
  Grid,
  Door: DoorIcon,
  DoorIcon,
  Number: NumberIcon,
  NumberIcon,
  Whatsapp: WhatsappIcon,
  WhatsappIcon,
  /** 旧菜单种子 ChatDotRound → WhatsApp 图标 */
  ChatDotRound: WhatsappIcon,
  OfficeBuilding,
  UserFilled,
  User,
  Setting,
  Avatar,
  Menu: MenuIcon,
  MenuIcon,
  SetUp,
  CollectionTag,
  Promotion,
  Document,
  Calendar,
  Notebook,
  DocumentDelete,
  Ticket,
  Tickets,
  Wallet,
  Coin,
  Money,
  Timer,
}

export function resolveMenuIcon(icon?: string | null): Component {
  const key = (icon || '').trim()
  return (key && ICON_MAP[key]) || MenuIcon
}
