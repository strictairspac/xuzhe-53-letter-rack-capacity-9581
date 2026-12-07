import { meta } from './workspace'
import { defaultStartAt, seedDeliveryState } from '../domain/delivery'
import type { State } from './types'

const key = meta.slug + ':workspace:v1'

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    // 旧快照没有投递片段：补一份可演练的初始投递状态，刷新后仍保留。
    if (!data.delivery || !Array.isArray(data.delivery.letters) || !Array.isArray(data.delivery.bags)) {
      data.delivery = seedDeliveryState(defaultStartAt())
    }
    if (!Array.isArray(data.delivery.events)) data.delivery.events = []
    return data as State
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}
