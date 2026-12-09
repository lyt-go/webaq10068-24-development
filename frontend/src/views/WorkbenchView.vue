<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="open-inspect" type="button" @click="openInspect">
          核对旧提交
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div v-if="noticeMessage" class="notice-banner" data-testid="notice">{{ noticeMessage }}</div>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)" :data-record="row.record ?? ''">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>
            {{ row.status }}
            <span v-if="row.record === 'request'" class="state-badge" data-testid="request-badge">旧页面待确认请求（未生效）</span>
            <span v-else-if="row.record === 'adopted'" class="state-badge" data-testid="adopted-badge">已接办确认</span>
          </td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              class="link"
              type="button"
              :data-testid="`inspect-row-${row.id}`"
              @click="inspectRow(row)"
            >
              核对旧提交
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="showInspect" class="modal-backdrop" data-testid="inspect-modal">
      <div class="modal inspect-modal">
        <h3>核对旧提交</h3>
        <p class="page-desc">
          按原记录编号查撤回、之后提交，以及这笔登记是否还能继续。原记录编号可取工作台导出的清单里的 id，也可用稿件标识。
        </p>
        <form class="inspect-query" @submit.prevent="runInspect">
          <label class="create-field">
            <span>原记录编号 / 稿件标识</span>
            <input v-model="inspectInput" data-testid="inspect-input" placeholder="例如 1 或 DOMN-0001" />
          </label>
          <button class="btn primary" data-testid="inspect-query" type="submit">查询原记录</button>
          <button class="btn ghost" type="button" data-testid="inspect-close" @click="closeInspect">关闭</button>
        </form>

        <p v-if="inspectError" class="error-text" data-testid="inspect-error">{{ inspectError }}</p>

        <div v-if="inspectResult" class="inspect-result" data-testid="inspect-result">
          <p v-if="!inspectResult.found" class="error-text" data-testid="inspect-missing">{{ inspectResult.message }}</p>
          <template v-else>
            <article class="inspect-summary" data-testid="inspect-summary">
              <h4>原记录 #{{ inspectResult.recordId }}：当前状态「{{ inspectResult.currentStatus }}」</h4>
              <p data-testid="conflict-summary">{{ inspectResult.conflictSummary }}</p>
              <dl class="inspect-fields">
                <dt v-for="field in meta.fields" :key="field">{{ field }}</dt>
                <dd v-for="field in meta.fields" :key="field + '-value'">
                  {{ inspectResult.current ? inspectResult.current[field] ?? '—' : '—' }}
                </dd>
              </dl>
            </article>

            <article class="inspect-history" data-testid="inspect-history">
              <h4>原记录上的留痕</h4>
              <p v-if="!inspectResult.history.length" class="muted">这条原记录没有撤回或后续提交的留痕。</p>
              <ul v-else class="history-list">
                <li
                  v-for="event in inspectResult.history"
                  :key="event.id"
                  :data-testid="`history-${event.id}`"
                  :data-kind="event.kind"
                  :data-state="event.status"
                >
                  <strong>{{ historyLabel[event.kind] ?? event.kind }}</strong>
                  <span class="history-meta">
                    {{ event.from_status }} → {{ event.to_status }}
                    <span v-if="event.request_id">，记录 #{{ event.request_id }}</span>
                    <span v-if="event.resolved_at">，处理于 {{ formatTime(event.resolved_at) }}</span>
                    <span v-if="event.kind === 'adoption' && event.resolution">
                      ，{{ event.resolution.choice === 'adopt' ? '直接接本次待确认' : '重新登记确认' }}
                    </span>
                    <span v-if="event.kind === 'stale-request' && event.status === 'open'">，待接班人核对</span>
                    <span v-if="event.kind === 'stale-request' && event.status === 'superseded'">，已失效</span>
                  </span>
                  <span class="history-hash">字段指纹 {{ event.fields_hash }}</span>
                </li>
              </ul>
            </article>

            <article class="inspect-proposal" data-testid="inspect-proposal" :data-kind="inspectResult.proposal.kind">
              <h4>这笔登记能否继续：{{ inspectResult.proposal.label }}</h4>
              <p>{{ inspectResult.proposal.detail }}</p>
              <p v-if="inspectResult.proposal.disabledReason" class="muted">{{ inspectResult.proposal.disabledReason }}</p>

              <button
                v-if="inspectResult.proposal.kind === 'adopt' && inspectResult.proposal.doable"
                class="btn primary"
                data-testid="adopt-pending"
                type="button"
                :disabled="adopting"
                @click="confirmAdopt"
              >
                {{ adopting ? '处理中…' : '直接接本次待确认' }}
              </button>
              <button
                v-if="inspectResult.proposal.kind === 'redraft'"
                class="btn primary"
                data-testid="confirm-redraft"
                type="button"
                :disabled="adopting"
                @click="confirmRedraft"
              >
                {{ adopting ? '处理中…' : '按原字段重新登记并确认' }}
              </button>
              <p v-if="inspectResult.proposal.kind === 'fixed'" class="ok-text" data-testid="inspect-fixed">
                这笔冲突已核对完成，只保留一个有效结果。
              </p>
            </article>
          </template>
        </div>
      </div>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import {
  confirmTakeover,
  createEntry,
  downloadEntries,
  inspectRecord,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { ActionResult, EntryRow, InspectResult } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const noticeMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showInspect = ref(false)
const inspectInput = ref('')
const inspectResult = ref<InspectResult | null>(null)
const inspectError = ref('')
const adopting = ref(false)
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const historyLabel: Record<string, string> = {
  withdrawal: '撤回',
  'stale-request': '旧页面后续提交',
  adoption: '接班人核对',
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

function describeResult(result: ActionResult) {
  noticeMessage.value = result.message
  if (result.conflict) {
    errorMessage.value =
      `这条记录已在其他页面变更：旧页面看到「${result.conflict.expectedStatus}」，以落盘实际「${result.conflict.actualStatus}」为准` +
      (result.requestId ? `；本次登记留在待确认请求记录 #${result.requestId}，未直接生效` : '')
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  noticeMessage.value = ''
  try {
    // 带上这一页看到的版本：另一个标签页改过之后，旧页面的动作不会覆盖已落盘的结果。
    const result = await applyAction(meta.key, Number(row.id), action, {
      status: String(row.status),
      version: Number(row.version) || 1,
    })
    if (result.conflict) describeResult(result)
    else if (!result.ok) throw new Error(result.message)
    await reload()
    if (showInspect.value && inspectResult.value) await runInspect()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function openInspect() {
  showInspect.value = true
  inspectError.value = ''
  inspectResult.value = null
  inspectInput.value = ''
  noticeMessage.value = ''
  errorMessage.value = ''
}

function closeInspect() {
  showInspect.value = false
  inspectError.value = ''
  inspectResult.value = null
}

function inspectRow(row: EntryRow) {
  showInspect.value = true
  inspectError.value = ''
  inspectResult.value = null
  inspectInput.value = String(row.record === 'request' && row.original_id ? row.original_id : row.id)
  void runInspect()
}

async function runInspect() {
  inspectError.value = ''
  try {
    inspectResult.value = await inspectRecord(meta.key, inspectInput.value.trim())
  } catch (error) {
    inspectError.value = error instanceof Error ? error.message : '核对失败'
  }
}

async function confirmAdopt() {
  if (!inspectResult.value || inspectResult.value.proposal.kind !== 'adopt') return
  adopting.value = true
  inspectError.value = ''
  try {
    const result = await confirmTakeover(meta.key, inspectResult.value.recordId, 'adopt')
    if (!result.ok) throw new Error(result.message)
    noticeMessage.value = result.message
    await reload()
    await runInspect()
  } catch (error) {
    inspectError.value = error instanceof Error ? error.message : '接办失败'
  } finally {
    adopting.value = false
  }
}

async function confirmRedraft() {
  if (!inspectResult.value || inspectResult.value.proposal.kind !== 'redraft') return
  adopting.value = true
  inspectError.value = ''
  try {
    const result = await confirmTakeover(meta.key, inspectResult.value.recordId, 'reconfirmation')
    if (!result.ok) throw new Error(result.message)
    noticeMessage.value = result.message
    await reload()
    await runInspect()
  } catch (error) {
    inspectError.value = error instanceof Error ? error.message : '重新登记失败'
  } finally {
    adopting.value = false
  }
}

function formatTime(value: string) {
  try {
    return new Date(value).toLocaleString()
  } catch {
    return value
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

watch(
  () => props.moduleKey,
  () => {
    closeInspect()
    void reload()
  },
)

onMounted(() => {
  void reload()
})

// 首次打开才有示例数据可播种：播种完成后再读一次，避免首屏停在空列表。
window.addEventListener('script-guard-desk:seeded', () => {
  void reload()
})
</script>
