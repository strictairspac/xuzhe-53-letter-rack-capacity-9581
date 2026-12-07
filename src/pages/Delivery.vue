<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../store'
import { meta, rowTime } from '../core/workspace'
import SectionHead from '../components/SectionHead.vue'
import { beijingInputToIso, beijingLocalInput, clockLabel, planRoute, stopLabel } from '../domain/delivery'

const app = useWorkspace()
const error = ref('')
const courierA = ref('早班甲')
const courierB = ref('早班乙')
const startInput = ref(beijingLocalInput(app.state.delivery.startAt))

const delivery = computed(() => app.state.delivery)
const letters = computed(() => delivery.value.letters)
const bag = computed(() => delivery.value.bags[0])
const plan = computed(() => planRoute(delivery.value.letters, delivery.value.startAt))
const issuedIds = computed(() => letters.value.filter(letter => letter.issued).map(letter => letter.id))
const allDelivered = computed(() => letters.value.every(letter => letter.delivered))

function fail(message: string) {
  error.value = message
}
function ok() {
  error.value = ''
}

function issueAll() {
  const pending = letters.value.filter(letter => !letter.issued).map(letter => letter.id)
  const message = workspace.issueDelivery(pending)
  if (message) fail(message)
  else ok()
}

// 两人同时提交领袋单：用同步任务队列串行化两次提交，模拟并发到达。
function submitBothClaims() {
  if (!bag.value) return
  const first = courierA.value.trim()
  const second = courierB.value.trim()
  if (!first || !second) return fail('请填写两位领袋人姓名。')
  const messageA = workspace.claimDelivery(bag.value.id, first)
  if (messageA) return fail(messageA)
  const messageB = workspace.claimDelivery(bag.value.id, second)
  if (messageB) fail(messageB)
  else ok()
}

function sign(letterId: string, retry = false) {
  const message = workspace.receiveDelivery(letterId, retry)
  if (message) fail(message)
  else ok()
}

function saveStart() {
  const iso = beijingInputToIso(startInput.value)
  if (!iso) return fail('请填写有效的出发时间。')
  const message = workspace.setDeliveryStart(iso)
  if (message) fail(message)
  else ok()
}

function reset() {
  const message = workspace.resetDelivery()
  if (message) fail(message)
  else {
    startInput.value = beijingLocalInput(app.state.delivery.startAt)
    ok()
  }
}

const timelineRows = computed(() => {
  const rows: { key: string; label: string; elapsed: number; clock: string; tone: 'good' | 'warn' | 'neutral'; done: boolean }[] = []
  for (const step of plan.value.steps) {
    rows.push({
      key: 'S-' + step.seq,
      label: step.done ? `${step.label}（已签收）` : step.label,
      elapsed: step.elapsed,
      clock: clockLabel(delivery.value.startAt, step.elapsed),
      tone: step.kind === 'close' ? 'neutral' : step.slaMet === false ? 'warn' : 'good',
      done: Boolean(step.done),
    })
  }
  return rows
})
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[4]" hint="只派已签发的归袋信，借位信按原地址送；同袋并发只交一人，签收回执重试幂等不重复销信。">
      <AppButton @click="reset">复位演练</AppButton>
    </SectionHead>

    <div class="work-grid delivery-grid">
      <div class="result-stack">
        <!-- 出发与签发 -->
        <section class="panel">
          <div class="actions"><h2>1. 签发与出发</h2><StatusPill :tone="issuedIds.length === letters.length ? 'good' : 'neutral'">{{ issuedIds.length }}/{{ letters.length }} 已签发</StatusPill></div>
          <p class="rule-line">每袋只派已签发的归袋信；未签发的信不进入上门顺序。</p>
          <div class="actions action-row">
            <label class="inline-time">街口出发时间
              <input type="datetime-local" v-model="startInput" :disabled="app.state.role === 'reader'" />
            </label>
            <AppButton :disabled="app.state.role === 'reader'" @click="saveStart">保存时间</AppButton>
            <AppButton primary :disabled="app.state.role !== 'reviewer' || issuedIds.length === letters.length" @click="issueAll">复核员签发袋内两封</AppButton>
          </div>
          <p v-if="app.state.role !== 'reviewer' && issuedIds.length < letters.length" class="hint-text">请切换到复核员签发。</p>
        </section>

        <!-- 领袋并发 -->
        <section class="panel">
          <div class="actions"><h2>2. 两人同提交领袋单</h2>
            <StatusPill :tone="bag?.holder ? 'good' : 'neutral'">{{ bag?.holder ? `持有人：${bag.holder}` : '待领取' }}</StatusPill>
          </div>
          <p class="rule-line">同一袋只交一人；先落库的提交成为持有人，后到的领袋单被拒并留痕。</p>
          <div class="form-grid compact action-row">
            <label class="field"><span>领袋人甲</span><input v-model="courierA" :disabled="app.state.role === 'reader'" /></label>
            <label class="field"><span>领袋人乙</span><input v-model="courierB" :disabled="app.state.role === 'reader'" /></label>
          </div>
          <div class="actions action-row">
            <AppButton primary :disabled="app.state.role === 'reader' || !bag || Boolean(bag.holder)" @click="submitBothClaims">两人同时提交领袋单</AppButton>
          </div>
        </section>

        <!-- 袋内信件与签收 -->
        <section class="panel">
          <h2>3. 袋内两封 · 逐户签收</h2>
          <p class="rule-line">近户随时在家，签收 10 分钟；街尾急信交到手即可走，要求 10 分钟内收到。送完一户刷新页面，状态保留后接着送另一户。</p>
          <div class="letter-list">
            <article v-for="letter in letters" :key="letter.id" class="letter-card" :class="{ done: letter.delivered }">
              <div class="letter-head">
                <strong>{{ letter.title }}</strong>
                <StatusPill :tone="letter.delivered ? 'good' : letter.issued ? 'neutral' : 'warn'">{{ letter.delivered ? '已签收' : letter.issued ? '已签发待送' : '未签发' }}</StatusPill>
              </div>
              <p class="letter-meta">
                落点：{{ stopLabel(letter.address) }}
                <span v-if="letter.urgent"> · 急信（期望 ≤10 分钟到手）</span>
                <span v-else> · 普通签收（10 分钟）</span>
                <span v-if="letter.borrowed"> · 借位信，照{{ stopLabel(letter.address) }}原地址送</span>
              </p>
              <p v-if="letter.receiptId" class="letter-meta">回执：{{ letter.receiptId }}（已销信）</p>
              <div class="actions action-row">
                <AppButton primary :disabled="app.state.role === 'reader' || !letter.issued || letter.delivered || !bag?.holder" @click="sign(letter.id)">{{ letter.urgent ? '交到本人（即走）' : '上门签收（10 分钟）' }}</AppButton>
                <AppButton :disabled="app.state.role === 'reader' || !letter.issued || !bag?.holder" @click="sign(letter.id, true)">重试提交签收回执</AppButton>
              </div>
              <p v-if="letter.delivered" class="hint-text">已完成：刷新页面后该户仍保持已签收，可继续送另一户。</p>
            </article>
          </div>
        </section>
      </div>

      <!-- 排程结果 -->
      <div class="result-stack">
        <section class="panel">
          <div class="actions"><h2>上门顺序与时间表</h2>
            <StatusPill :tone="plan.metAllSla ? 'good' : 'warn'">{{ plan.metAllSla ? '急信时限达成' : '急信超时' }}</StatusPill>
          </div>
          <p class="rule-line">从街口出发、到街尾收班；满足急信 10 分钟的前提下最少回头路。每半段步行 5 分钟。</p>
          <div class="route-order">
            <span v-for="(stop, index) in plan.order" :key="stop" class="route-stop">
              {{ stopLabel(stop) }}<template v-if="index < plan.order.length - 1"> → </template>
            </span>
          </div>
          <dl class="metrics">
            <div class="metric"><dt>回头路</dt><dd><strong>{{ plan.backtrack }} 分钟</strong><small>在急信时限约束下的最小值</small></dd></div>
            <div class="metric"><dt>收班时刻</dt><dd><strong>{{ clockLabel(delivery.startAt, plan.finishAt) }}</strong><small>出发后 {{ plan.finishAt }} 分钟于街尾</small></dd></div>
          </dl>
          <div class="table-scroll action-row">
            <table>
              <thead><tr><th>环节</th><th>累计</th><th>钟点</th></tr></thead>
              <tbody>
                <tr v-for="row in timelineRows" :key="row.key" :class="{ 'row-done': row.done }">
                  <td>{{ row.label }}</td>
                  <td>T+{{ row.elapsed }} 分</td>
                  <td>{{ row.clock }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="allDelivered" class="close-banner">两户均已签收，{{ clockLabel(delivery.startAt, plan.finishAt) }} 在街尾收班。</div>
        </section>

        <section class="panel">
          <h2>两户签收与收班时间</h2>
          <div class="table-scroll">
            <table>
              <thead><tr><th>户别</th><th>签收完成（相对）</th><th>钟点</th><th>时限</th><th>状态</th></tr></thead>
              <tbody>
                <tr v-for="row in plan.signTimes" :key="row.letterId">
                  <td>{{ row.duration === 0 ? `${stopLabel(row.address)}（急信）` : stopLabel(row.address) }}</td>
                  <td>T+{{ row.elapsed }} 分</td>
                  <td>{{ clockLabel(delivery.startAt, row.elapsed) }}</td>
                  <td><StatusPill :tone="row.slaMet ? 'good' : 'warn'">{{ row.slaMet ? '满足' : '超时' }}</StatusPill></td>
                  <td><StatusPill :tone="row.done ? 'good' : 'neutral'">{{ row.done ? '已签收' : '待送' }}</StatusPill></td>
                </tr>
                <tr>
                  <td>街尾收班</td><td>T+{{ plan.finishAt }} 分</td><td>{{ clockLabel(delivery.startAt, plan.finishAt) }}</td>
                  <td><StatusPill tone="neutral">收班点</StatusPill></td><td>—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <h2>操作留痕（刷新保留）</h2>
          <ul v-if="delivery.events.length" class="event-log">
            <li v-for="event in [...delivery.events].reverse()" :key="event.id">
              <small>{{ rowTime(event.at) }}</small><span :class="'event-kind event-' + event.kind">{{ event.message }}</span>
            </li>
          </ul>
          <p v-else class="hint-text">暂无操作记录。</p>
        </section>
      </div>
    </div>

    <p v-if="error" class="feedback" role="alert">{{ error }}</p>
  </main>
</template>
