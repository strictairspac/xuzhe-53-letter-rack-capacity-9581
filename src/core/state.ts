import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import { claimBag, defaultStartAt, issueLetters, receiveLetter, resetDelivery, seedDeliveryState } from '../domain/delivery'
import type { Item, Parameters, Role, Snapshot, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', delivery: seedDeliveryState(defaultStartAt()) }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    issueDelivery(letterIds: string[], note?: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发归袋信。'
      if (!letterIds.length) return '请选择要签发的归袋信。'
      const known = new Set(current.delivery.letters.map(letter => letter.id))
      if (!letterIds.every(id => known.has(id))) return '存在已不在袋中的信件，请刷新后重试。'
      return commit({ ...current, delivery: issueLetters(current.delivery, letterIds, new Date().toISOString(), note) })
    },
    claimDelivery(bagId: string, courier: string) {
      if (current.role === 'reader') return '访客仅可查看投递排程。'
      const name = courier.trim()
      if (!name) return '请填写领袋人姓名。'
      return commit({ ...current, delivery: claimBag(current.delivery, bagId, name, new Date().toISOString()) })
    },
    receiveDelivery(letterId: string, retry = false) {
      if (current.role === 'reader') return '访客仅可查看投递排程。'
      const bag = current.delivery.bags.find(item => item.letterIds.includes(letterId))
      if (bag && !bag.holder) return '该袋尚未被领取，无法上门签收。'
      const letter = current.delivery.letters.find(item => item.id === letterId)
      if (!letter) return '信件不存在，请刷新后重试。'
      if (!letter.issued) return '只派已签发的归袋信，请先由复核员签发。'
      return commit({ ...current, delivery: receiveLetter(current.delivery, letterId, new Date().toISOString(), retry) })
    },
    setDeliveryStart(startAt: string) {
      if (current.role === 'reader') return '访客仅可查看投递排程。'
      const time = new Date(startAt)
      if (Number.isNaN(time.getTime())) return '请填写有效的出发时间。'
      return commit({ ...current, delivery: { ...current.delivery, startAt: time.toISOString() } })
    },
    resetDelivery() {
      if (current.role === 'reader') return '访客仅可查看投递排程。'
      return commit({ ...current, delivery: resetDelivery(current.delivery, new Date().toISOString()) })
    },
  }
}

export const workspace = createWorkspace()
