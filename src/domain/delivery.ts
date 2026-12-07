// 上门投递域：路线排程、领袋并发控制、签收回执幂等。
// 所有规则都写成纯函数，页面只负责把 state 里的片段喂进来并展示结果。

export type Stop = 'head' | 'mid' | 'tail'

export type DeliveryLetter = {
  id: string
  title: string
  /** 投递落点。借位信按原地址送，所以这里始终记原目的区。 */
  address: Stop
  urgent: boolean
  /** 借位信：物理上放在异区袋中，但按原地址投递。 */
  borrowed: boolean
  issued: boolean
  delivered: boolean
  /** 已生成的签收回执编号；重试时沿用，不会重复销信。 */
  receiptId?: string
}

export type DeliveryBag = {
  id: string
  name: string
  letterIds: string[]
  /** 同一袋两人同时提交只交给一人：一旦有持有人即锁定。 */
  holder?: string
  claimedAt?: string
}

export type DeliveryEvent = {
  id: string
  at: string
  kind: 'issue' | 'claim' | 'claim-rejected' | 'receive' | 'retry' | 'reset'
  message: string
}

export type DeliveryState = {
  startAt: string
  letters: DeliveryLetter[]
  bags: DeliveryBag[]
  events: DeliveryEvent[]
}

export type PlanStep = {
  seq: number
  kind: 'walk' | 'serve' | 'close'
  from: Stop
  to: Stop
  label: string
  elapsed: number
  duration: number
  letterId?: string
  slaMet?: boolean
  /** 该封信在当前状态下已经签收（刷新后仍保留在路线上并标记完成）。 */
  done?: boolean
}

export type DeliveryPlan = {
  order: Stop[]
  steps: PlanStep[]
  /** 回头路总时长（分钟）。 */
  backtrack: number
  finishAt: number
  metAllSla: boolean
  signTimes: { letterId: string; address: Stop; elapsed: number; duration: number; slaMet: boolean; done: boolean }[]
  summary: string
}

const STOP_LABEL: Record<Stop, string> = { head: '街口', mid: '正中近户', tail: '街尾' }
export const stopLabel = (stop: Stop) => STOP_LABEL[stop]

const STOP_POSITION: Record<Stop, number> = { head: 0, mid: 1, tail: 2 }
const HALF_SEGMENT_MINUTES = 5
const SIGN_MINUTES = 10

export const routeTiming = {
  halfSegment: HALF_SEGMENT_MINUTES,
  sign: SIGN_MINUTES,
  walkBetween(from: Stop, to: Stop) {
    return Math.abs(STOP_POSITION[to] - STOP_POSITION[from]) * HALF_SEGMENT_MINUTES
  },
}

export function clockLabel(startAt: string, elapsedMinutes: number) {
  const start = new Date(startAt)
  if (Number.isNaN(start.getTime())) return `T+${elapsedMinutes} 分钟`
  const at = new Date(start.getTime() + elapsedMinutes * 60_000)
  // 演示场景固定按东八区钟点呈现，避免运行环境时区影响上门时刻。
  const parts = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai',
  }).formatToParts(at)
  const hour = parts.find(part => part.type === 'hour')?.value ?? '00'
  const minute = parts.find(part => part.type === 'minute')?.value ?? '00'
  return `${hour}:${minute}`
}

/** 把 ISO 时刻转成东八区墙钟的 datetime-local 值（YYYY-MM-DDTHH:mm）。 */
export function beijingLocalInput(iso: string) {
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hour12: false, timeZone: 'Asia/Shanghai',
  }).formatToParts(time)
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour') === '24' ? '00' : value('hour')}:${value('minute')}`
}

/** 把东八区墙钟的 datetime-local 值解释为 UTC ISO。 */
export function beijingInputToIso(local: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!match) return ''
  const [, year, month, day, hour, minute] = match
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour) - 8, Number(minute))).toISOString()
}

/**
 * 排上门顺序。
 * 只排已签发的归袋信；借位信按原地址送。
 * 从街口出发、到街尾收班；急信须在 10 分钟内交到手；在满足急信时限的前提下少走回头路。
 */
export function planRoute(letters: DeliveryLetter[], startAt: string): DeliveryPlan {
  // 已签发的信都排在路线上；已签收的保留并标记完成，保证刷新后两户签收时间与收班时间不丢失。
  const active = letters.filter(letter => letter.issued)
  const stops = new Set(active.map(letter => letter.address))
  const hasUrgent = active.some(letter => letter.urgent)
  const urgentAtTail = active.some(letter => letter.urgent && letter.address === 'tail')

  // 候选顺序：始终街口出发、街尾收班。
  const candidates: Stop[][] = []
  const pushOrder = (order: Stop[]) => {
    if (!candidates.some(candidate => candidate.join('>') === order.join('>'))) candidates.push(order)
  }
  pushOrder(['head', 'tail'])
  if (stops.has('mid')) {
    pushOrder(['head', 'mid', 'tail'])
    pushOrder(['head', 'tail', 'mid', 'tail'])
  }

  const evaluate = (order: Stop[]) => {
    // 可行性：顺序必须覆盖每一封在途信的落点，否则有住户被漏排。
    const covered = new Set(order)
    const feasible = [...stops].every(stop => covered.has(stop))
    let elapsed = 0
    let current: Stop = 'head'
    let totalWalk = 0
    const steps: PlanStep[] = []
    const signTimes: DeliveryPlan['signTimes'] = []
    const served = new Set<string>()
    let metAllSla = true

    for (let index = 1; index < order.length; index += 1) {
      const to = order[index]
      const walking = routeTiming.walkBetween(current, to)
      if (walking > 0) {
        totalWalk += walking
        elapsed += walking
        steps.push({
          seq: steps.length + 1,
          kind: 'walk',
          from: current,
          to,
          label: `${STOP_LABEL[current]} → ${STOP_LABEL[to]}（步行 ${walking} 分钟）`,
          elapsed,
          duration: walking,
        })
      }

      // 同一落点可能在顺序中重复（街尾急信先送、收班前再回到街尾）：每封信只服务一次。
      const here = active.filter(letter => letter.address === to && !served.has(letter.id))
      for (const letter of here) {
        served.add(letter.id)
        const duration = letter.urgent ? 0 : SIGN_MINUTES
        const slaMet = !letter.urgent || elapsed <= 10
        if (letter.urgent && !slaMet) metAllSla = false
        elapsed += duration
        steps.push({
          seq: steps.length + 1,
          kind: 'serve',
          from: to,
          to,
          label: letter.urgent
            ? `${letter.title}：急信交到手即走（${STOP_LABEL[to]}，用时 ${elapsed} 分钟）`
            : `${letter.title}：上门签收（${SIGN_MINUTES} 分钟）`,
          elapsed,
          duration,
          letterId: letter.id,
          slaMet,
          done: letter.delivered,
        })
        signTimes.push({ letterId: letter.id, address: to, elapsed, duration, slaMet, done: letter.delivered })
      }
      current = to
    }

    const closing = routeTiming.walkBetween(current, 'tail')
    totalWalk += closing
    steps.push({
      seq: steps.length + 1,
      kind: 'close',
      from: current,
      to: 'tail',
      label: current === 'tail' ? '已在街尾，原地收班' : `回到街尾收班（步行 ${closing} 分钟）`,
      elapsed: elapsed + closing,
      duration: closing,
    })
    elapsed += closing

    // 回头路：相对街口直达街尾的单调步行，多走出的路程。
    const monotone = routeTiming.walkBetween('head', 'tail')
    const backtrack = Math.max(0, totalWalk - monotone)

    return { feasible, order, steps, backtrack, finishAt: elapsed, metAllSla, signTimes, summary: '' }
  }

  const evaluated = candidates
    .map(evaluate)
    .filter(option => option.feasible)
    .sort((a, b) => Number(b.metAllSla) - Number(a.metAllSla) || a.backtrack - b.backtrack || a.finishAt - b.finishAt)
  const best = evaluated[0] ?? evaluate(['head', 'tail'])
  const urgentNote = !active.length
    ? '在途信件均已签收；'
    : urgentAtTail
      ? '街尾急信 10 分钟内到手，先直达街尾；'
      : hasUrgent
        ? '按急信时限安排顺序；'
        : '无急信时限约束；'
  best.summary = `${urgentNote}顺序 ${best.order.map(stop => STOP_LABEL[stop]).join(' → ')}，回头路 ${best.backtrack} 分钟，${clockLabel(startAt, best.finishAt)} 在街尾收班。`
  return best
}

export const defaultStartAt = () => {
  // 演示统一从今天 17:30（东八区）出发，直接给出对应的 UTC 时刻，避免依赖运行环境时区。
  const now = new Date()
  const utcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 17, 30))
  utcDay.setUTCHours(utcDay.getUTCHours() - 8)
  return utcDay.toISOString()
}

export function seedDeliveryState(nowIso: string): DeliveryState {
  return {
    startAt: nowIso,
    letters: [
      { id: 'L-MID-01', title: '近户签收回执信', address: 'mid', urgent: false, borrowed: false, issued: false, delivered: false },
      { id: 'L-TAIL-09', title: '街尾加急归袋信', address: 'tail', urgent: true, borrowed: true, issued: false, delivered: false },
    ],
    bags: [
      { id: 'BAG-07', name: '晚班七号袋（袋内两封）', letterIds: ['L-MID-01', 'L-TAIL-09'] },
    ],
    events: [],
  }
}

function nextEventId(events: DeliveryEvent[]) {
  return 'EV-' + String(events.length + 1).padStart(3, '0')
}

/** 复核员签发归袋信：只签发的信才能排进上门顺序。 */
export function issueLetters(previous: DeliveryState, letterIds: string[], at: string, note = '复核员签发归袋信'): DeliveryState {
  const ids = new Set(letterIds)
  const letters = previous.letters.map(letter => ids.has(letter.id) ? { ...letter, issued: true } : letter)
  const events = [...previous.events, { id: nextEventId(previous.events), at, kind: 'issue' as const, message: `${note}：${letterIds.join('、')}` }]
  return { ...previous, letters, events }
}

/**
 * 领袋：两人同时提交，同袋只交一人。
 * 纯函数先判断再落状态，后到的提交拿不到持有人资格。
 */
export function claimBag(previous: DeliveryState, bagId: string, courier: string, at: string): DeliveryState {
  const bag = previous.bags.find(item => item.id === bagId)
  if (!bag) return previous
  if (bag.holder && bag.holder !== courier) {
    return {
      ...previous,
      events: [...previous.events, {
        id: nextEventId(previous.events), at, kind: 'claim-rejected',
        message: `${courier} 领取 ${bag.name} 被拒：该袋已交给 ${bag.holder}，同袋不重复交人。`,
      }],
    }
  }
  if (bag.holder === courier) {
    return {
      ...previous,
      events: [...previous.events, {
        id: nextEventId(previous.events), at, kind: 'claim-rejected',
        message: `${courier} 重复提交领袋单：${bag.name} 已在其手上，不重复处理。`,
      }],
    }
  }
  const bags = previous.bags.map(item => item.id === bagId ? { ...item, holder: courier, claimedAt: at } : item)
  return {
    ...previous,
    bags,
    events: [...previous.events, {
      id: nextEventId(previous.events), at, kind: 'claim',
      message: `${bag.name} 交给 ${courier}；同袋并发的其余领袋单不再交人。`,
    }],
  }
}

/**
 * 签收：回执重试不重复销信。
 * 已签收的信再次提交只记一次重试事件，沿用原回执号，delivered 不会被翻转第二次。
 */
export function receiveLetter(previous: DeliveryState, letterId: string, at: string, retry = false): DeliveryState {
  const letter = previous.letters.find(item => item.id === letterId)
  if (!letter) return previous
  if (letter.delivered) {
    return {
      ...previous,
      events: [...previous.events, {
        id: nextEventId(previous.events), at, kind: 'retry',
        message: `${letter.title} 的签收回执重试：回执 ${letter.receiptId} 已销信，幂等返回，不重复销信。`,
      }],
    }
  }
  const receiptId = 'RC-' + letterId
  const letters = previous.letters.map(item => item.id === letterId ? { ...item, delivered: true, receiptId } : item)
  return {
    ...previous,
    letters,
    events: [...previous.events, {
      id: nextEventId(previous.events), at, kind: 'receive',
      message: `${letter.title} 已${letter.urgent ? '交到本人（急信即走）' : '上门签收'}，回执 ${receiptId}${retry ? '（本次为重试提交）' : ''}。`,
    }],
  }
}

export function resetDelivery(previous: DeliveryState, at: string): DeliveryState {
  const fresh = seedDeliveryState(previous.startAt)
  return { ...fresh, events: [{ id: nextEventId(previous.events), at, kind: 'reset', message: '投递排程已复位，可重新演练签发、领袋与签收。' }] }
}
