import type { Item, Parameters, Result } from '../core/types'

type Slot = { item: Item; left: number; capacity: number; blocked: number }

function positive(value: unknown) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.max(0, numeric) : 0
}

const fraction = (value: number) => Number(value.toFixed(1))

export function evaluate(items: Item[], parameters: Parameters): Result {
  const clearance = positive(parameters.clearance)
  const extra = positive(parameters.extra)
  const reserve = positive(parameters.reserve)
  const borrowing = parameters.overflow === '允许标记借位'
  const slots: Slot[] = items.filter(item => item.values.kind === '插袋').map(item => {
    const capacity = positive(item.values.thickness)
    const blocked = positive(item.values.occupied) + clearance + extra
    return { item, capacity, blocked, left: Math.max(0, capacity - blocked) }
  })
  const batches = items.filter(item => item.values.kind === '信件批')
    .sort((a, b) => positive(b.values.priority) - positive(a.values.priority) || a.id.localeCompare(b.id))
  const findings: Result['findings'] = []
  let held = 0
  let delivered = 0
  let borrowed = 0
  for (const item of batches) {
    const quantity = Math.floor(positive(item.values.quantity))
    const each = positive(item.values.thickness)
    const split = item.values.split === '允许拆分'
    let remaining = quantity
    const trace: string[] = []
    const needed = new Set<Slot>()
    while (each > 0 && remaining > 0) {
      const options = slots.flatMap(slot => {
        const foreign = item.values.zone !== slot.item.values.zone
        if (needed.has(slot) || (foreign && !borrowing)) return []
        const usable = slot.left - (foreign ? reserve : 0)
        const take = Math.min(remaining, Math.max(0, Math.floor((usable + 1e-8) / each)))
        if (!take || !split && take < remaining) return []
        return [{ slot, foreign, take, residue: usable - take * each }]
      }).sort((a, b) => Number(a.foreign) - Number(b.foreign) || b.take - a.take || a.residue - b.residue || a.slot.item.id.localeCompare(b.slot.item.id))
      const option = options[0]
      if (!option) break
      const { slot, foreign, take } = option
      slot.left = Math.max(0, slot.left - take * each)
      needed.add(slot)
      remaining -= take
      if (foreign) borrowed += take
      trace.push(`${slot.item.name} × ${take}${foreign ? '（借位）' : ''}`)
    }
    held += remaining
    delivered += quantity - remaining
    findings.push({
      id: item.id, title: item.name,
      detail: `${trace.join('、') || '未能分配格口'}${remaining ? ` · ${remaining} 封回台复点` : ''}`,
      value: `${quantity - remaining}/${quantity} 封`, tone: remaining ? 'warn' : 'good',
    })
  }
  for (const slot of slots) {
    if (slot.blocked > slot.capacity) findings.push({ id: slot.item.id, title: slot.item.name, detail: '已有信件和保留空间超出格口容量。', value: '暂停投放', tone: 'warn' })
  }
  return {
    headline: !batches.length ? '待录入信件批次' : !slots.length ? '待登记目的区插袋' : held ? `${held} 封需留置` : '本班信件均已归袋',
    summary: `每袋扣除 ${clearance} mm 留手空间和 ${extra} mm 额外占用。${borrowing ? `借位须余 ${reserve} mm。` : '仅配对目的区插袋。'}`,
    metrics: [
      { label: '已归袋', value: `${delivered} 封`, detail: '包含本区与标记借位的信件' },
      { label: '异区借位', value: `${borrowed} 封`, detail: '须贴原目的区便签以便下班复点' },
      { label: '全柜可见余厚', value: `${fraction(slots.reduce((sum, slot) => sum + slot.left, 0))} mm`, detail: '已经扣除空间预留' },
    ],
    findings,
    plot: { title: '插袋余厚与容积上限', unit: 'mm', variant: 'bars', marks: slots.map(slot => ({ label: slot.item.name, value: fraction(slot.left), limit: slot.capacity, group: String(slot.item.values.zone) })) },
  }
}
