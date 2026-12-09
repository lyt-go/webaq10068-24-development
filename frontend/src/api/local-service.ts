import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, ensureSeeded, listRows, resetRows, saveRows } from '@/data/local-store'
import type {
  ActionResult,
  AuditEvent,
  EntryRow,
  InspectResult,
  ModuleMeta,
  OverviewResult,
  PageResult,
} from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

// 冲突留痕：撤回、旧页面的后续请求、接班人的确认另存一份，不随记录被覆盖。
// 同一编号（稿件标识）可对应多条记录，留痕按「原记录编号」归拢，供核对入口按原编号查回。
const EVENTS_KEY = 'script-guard-desk:conflicts'
const EVENTS_LIMIT = 500

function now(): string {
  return new Date().toISOString()
}

function readEvents(): AuditEvent[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const raw = window.localStorage.getItem(EVENTS_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as AuditEvent[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeEvents(events: AuditEvent[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(EVENTS_KEY, JSON.stringify(events.slice(-EVENTS_LIMIT)))
}

function appendEvent(event: Omit<AuditEvent, 'id'>): AuditEvent {
  const events = readEvents()
  const id = Math.max(0, ...events.map((item) => Number(item.id) || 0)) + 1
  const saved: AuditEvent = { ...event, id }
  events.push(saved)
  writeEvents(events)
  return saved
}

function updateEvents(events: AuditEvent[]): void {
  writeEvents(events)
}

function hashFields(values: Record<string, string>): string {
  let hash = 5381
  const text = Object.entries(values)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\u0001')
  for (let index = 0; index < text.length; index++) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0
  }
  return `${hash}x${text.length}`
}

function pickFields(meta: ModuleMeta, row: EntryRow): Record<string, string> {
  return Object.fromEntries(meta.fields.map((field) => [field, String(row[field] ?? '')]))
}

// 各模块统一用「稿件标识」作为同一编号的归拢字段，旧页面与原记录都靠它对齐。
const CONFLICT_FIELD = '稿件标识'

function rowLink(_key: string, row: EntryRow): string {
  return String(row[CONFLICT_FIELD] ?? '')
}

function normalizeRow(row: EntryRow): EntryRow {
  return { ...row, version: Number(row.version) || 1 }
}

function primaryAction(meta: ModuleMeta): string {
  return meta.actions[0]
}

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key).map(normalizeRow), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export async function createEntry(key: string, values: Record<string, string>): Promise<ActionResult> {
  const meta = moduleMeta(key)
  const issues = (await domainFor(key)).validate(values)
  if (issues.length) {
    return { ok: false, message: `缺少必填字段：${issues.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
    version: 1,
  }
  saveRows(key, [...rows.map(normalizeRow), entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

type Expected = { status: string; version: number } | undefined

/** 找到原记录：可按 id，也可按稿件标识（CSV 里的原编号）。若给的是请求行编号，追溯原记录。 */
function resolveOriginal(key: string, rows: EntryRow[], input: string | number): EntryRow | null {
  const text = String(input).trim()
  const direct = rows.find((row) => Number(row.id) === Number(text))
  if (direct?.record === 'request' && direct.original_id) {
    return rows.find((row) => Number(row.id) === Number(direct.original_id)) ?? direct
  }
  if (direct) return direct
  const byLink = rows.find((row) => rowLink(key, row) === text && row.record !== 'request')
  return byLink ?? null
}

function openEvents(key: string, rowId: number): AuditEvent[] {
  return readEvents().filter(
    (event) => event.module === key && event.row_id === rowId && event.status === 'open',
  )
}

function latestWithdrawal(key: string, rowId: number): AuditEvent | null {
  const events = readEvents().filter(
    (event) => event.module === key && event.row_id === rowId && event.kind === 'withdrawal',
  )
  return events.length ? events[events.length - 1] : null
}

function latestAdoption(key: string, rowId: number): AuditEvent | null {
  const events = readEvents().filter(
    (event) => event.module === key && event.row_id === rowId && event.kind === 'adoption',
  )
  return events.length ? events[events.length - 1] : null
}

function supersedeRequests(key: string, originalId: number, resolutionChoice: string): void {
  const events = readEvents()
  const supersededRows: number[] = []
  for (const event of events) {
    if (event.module === key && event.row_id === originalId && event.kind === 'stale-request' && event.status === 'open') {
      event.status = 'superseded'
      event.resolved_at = now()
      event.resolution = { choice: resolutionChoice as 'reconfirmation' | 'adopt', row_id: originalId, status: '已撤回' }
      if (event.request_id) supersededRows.push(Number(event.request_id))
    }
  }
  updateEvents(events)
  if (!supersededRows.length) return
  const rows = listRows(key)
  const next = rows.map(normalizeRow)
  for (const reqId of supersededRows) {
    const index = next.findIndex((row) => Number(row.id) === reqId)
    if (index < 0) continue
    if (next[index].status === '待确认' && next[index].record === 'request') {
      next[index] = {
        ...next[index],
        status: '已撤回',
        pending: false,
        abnormal: true,
        version: (next[index].version || 1) + 1,
      }
    }
  }
  saveRows(key, next)
}

/**
 * 旧页面在记录已被另一个标签页撤回后，仍按当时看到的原记录提交。
 * 不把原记录改成已确认，也不让再次点击重复取得资格；只留一笔待确认请求，供核对入口接办。
 */
function recordStaleRequest(
  key: string,
  meta: ModuleMeta,
  original: EntryRow,
  values: Record<string, string>,
  expected?: Expected,
): ActionResult {
  const existing = openEvents(key, Number(original.id)).find((event) => event.kind === 'stale-request')
  if (existing) {
    return {
      ok: true,
      message: `原记录已撤回，旧页面的登记没有生效；这笔待确认请求已存在，请从核对入口接办（原记录编号 ${original.id}）`,
      requestId: existing.request_id,
      eventId: existing.id,
      conflict: {
        reason: 'withdrawn',
        expectedStatus: expected ? expected.status : String(original.status),
        actualStatus: String(original.status),
        expectedVersion: expected ? expected.version : Number(original.version) || 1,
        actualVersion: Number(original.version) || 1,
      },
    }
  }
  const adoption = latestAdoption(key, Number(original.id))
  if (adoption) {
    return {
      ok: false,
      message: `原记录已撤回且已由接班人完成核对，旧页面不能再发起登记；如仍需登记，请从核对入口重新登记`,
      conflict: {
        reason: 'resolved',
        expectedStatus: expected ? expected.status : String(original.status),
        actualStatus: String(original.status),
        expectedVersion: expected ? expected.version : Number(original.version) || 1,
        actualVersion: Number(original.version) || 1,
      },
    }
  }
  const withdrawal = latestWithdrawal(key, Number(original.id))
  const fields = Object.fromEntries(meta.fields.map((field) => [field, String(values[field] ?? original[field] ?? '').trim()]))
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const request: EntryRow = {
    id,
    ...fields,
    status: '待确认',
    pending: true,
    abnormal: false,
    version: 1,
    record: 'request',
    original_id: Number(original.id),
  }
  saveRows(key, [...rows.map(normalizeRow), request])
  const event = appendEvent({
    module: key,
    row_id: Number(original.id),
    link: rowLink(key, original),
    kind: 'stale-request',
    action: primaryAction(meta),
    from_status: String(original.status),
    to_status: '待确认',
    fields,
    fields_hash: hashFields(fields),
    actor: '旧页面',
    at: now(),
    request_id: id,
    origin_event_id: withdrawal?.id,
    status: 'open',
  })
  return {
    ok: true,
    message: `原记录已在其他页面撤回，旧页面的登记没有直接生效；已留下待确认请求（新记录 #${id}），请从核对入口按原记录编号 ${original.id} 接办`,
    requestId: id,
    eventId: event.id,
    conflict: {
      reason: 'withdrawn',
      expectedStatus: expected ? expected.status : String(original.status),
      actualStatus: String(original.status),
      expectedVersion: expected ? expected.version : Number(original.version) || 1,
      actualVersion: Number(original.version) || 1,
    },
  }
}

export async function runAction(
  key: string,
  id: number,
  action: string,
  expected?: Expected,
  values?: Record<string, string>,
): Promise<ActionResult> {
  const meta = moduleMeta(key)
  const target = (await domainFor(key)).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key).map(normalizeRow)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const current = rows[index]

  // 核对入口产生或接办过的记录，不能在旧表格里再次登记/确认；必须走核对入口。
  // 「撤回记录」不在拦截范围内：作废一条已接办的有效记录仍是正常工作台动作。
  if ((current.record === 'request' || current.record === 'adopted') && action !== meta.actions[meta.actions.length - 1]) {
    return {
      ok: false,
      message: current.record === 'request'
        ? `记录 #${id} 是旧页面的待确认请求，需从核对入口按原记录编号 ${current.original_id ?? ''} 接办`
        : `记录 #${id} 已由核对入口接办，不能再重复登记；如需调整请从核对入口查看原记录`,
    }
  }

  const mismatch =
    Boolean(expected) &&
    (expected!.status !== String(current.status) || Number(expected!.version) !== (Number(current.version) || 1))

  if (mismatch) {
    // 旧页面手里的原记录已被别的标签页撤回：走冲突留痕，而不是把撤回的记录复活。
    if (String(current.status) === '已撤回' && action === primaryAction(meta)) {
      const original = current.record === 'request' && current.original_id
        ? rows.find((row) => Number(row.id) === Number(current.original_id)) ?? current
        : current
      return recordStaleRequest(key, meta, original, pickFields(meta, current), expected)
    }
    if (String(current.status) === '已撤回' && action === meta.actions[meta.actions.length - 1]) {
      return { ok: true, message: `${meta.entity}已撤回，无需重复操作` }
    }
    return { ok: false, message: `这条记录已在其他页面变更（当前状态「${current.status}」），请刷新后按最新记录重新办理` }
  }

  // 没有带版本信息的旧页面直接点登记：已撤回的记录同样不能复活。
  if (action === primaryAction(meta) && String(current.status) === '已撤回') {
    const original = current.record === 'request' && current.original_id
      ? rows.find((row) => Number(row.id) === Number(current.original_id)) ?? current
      : current
    return recordStaleRequest(key, meta, original, pickFields(meta, current), expected)
  }

  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const isWithdraw = action === meta.actions[meta.actions.length - 1]
  const updated: EntryRow = {
    ...current,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
    version: (Number(current.version) || 1) + 1,
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)

  let eventId: number | undefined
  if (isWithdraw && target === lastStatus) {
    const withdrawal = appendEvent({
      module: key,
      row_id: Number(current.id),
      link: rowLink(key, current),
      kind: 'withdrawal',
      action,
      from_status: String(current.status),
      to_status: target,
      fields: pickFields(meta, current),
      fields_hash: hashFields(pickFields(meta, current)),
      actor: '工作台',
      at: now(),
      status: 'open',
    })
    eventId = withdrawal.id
  }
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」`, eventId }
}

/** 核对入口：按原记录编号（或稿件标识）查撤回、之后提交，以及这笔登记是否还能继续。 */
export function inspectRecord(key: string, input: string | number): InspectResult {
  const meta = moduleMeta(key)
  const rows = listRows(key).map(normalizeRow)
  const original = resolveOriginal(key, rows, input)
  const base: InspectResult = {
    ok: false,
    message: '',
    moduleKey: key,
    fields: meta.fields,
    recordId: Number(input) || 0,
    input: String(input),
    found: false,
    current: null,
    currentVersion: 0,
    currentStatus: '',
    history: [],
    withdrawal: null,
    pending: null,
    resolved: null,
    conflict: false,
    conflictSummary: '',
    proposal: { kind: 'none', label: '没有可继续的处理', detail: '', targetId: 0, doable: false, disabledReason: '未找到原记录', requiresReconfirmation: false },
    resolution: null,
  }
  if (!original) {
    base.message = `没有找到编号为「${input}」的${meta.entity}原记录`
    return base
  }
  const rowId = Number(original.id)
  const history = readEvents()
    .filter((event) => event.module === key && event.row_id === rowId)
    .sort((a, b) => a.id - b.id)
  const withdrawal = [...history].reverse().find((event) => event.kind === 'withdrawal') ?? null
  const pending = [...history].reverse().find((event) => event.kind === 'stale-request' && event.status === 'open') ?? null
  const resolved = [...history].reverse().find((event) => event.kind === 'adoption') ?? null
  const pendingRow =
    pending?.request_id != null ? rows.find((row) => Number(row.id) === Number(pending.request_id)) ?? null : null
  const pendingIsLive = Boolean(pendingRow && pendingRow.status === '待确认' && pendingRow.record === 'request')

  let proposal: InspectResult['proposal'] = base.proposal
  let conflictSummary = ''
  if (resolved) {
    conflictSummary = `原记录 #${rowId} 已撤回，并已由${resolved.resolution?.choice === 'adopt' ? '接班人接办旧页面的待确认请求' : '接班人重新登记'}完成核对，只保留一个有效结果`
    proposal = {
      kind: 'fixed',
      label: '已核对完成',
      detail: `原记录保持「已撤回」；本次有效结果见记录 #${resolved.request_id ?? rowId}（${resolved.resolution?.status ?? '已确认'}）`,
      targetId: Number(resolved.request_id ?? rowId),
      doable: false,
      disabledReason: '这笔冲突已处理，无需重复接办',
      requiresReconfirmation: false,
    }
  } else if (pending && pendingIsLive) {
    conflictSummary = `原记录 #${rowId} 已撤回，旧页面随后仍按原记录提交了一笔待确认请求（记录 #${pendingRow?.id}）。原撤回与本次请求都在，尚未生效`
    proposal = {
      kind: 'adopt',
      label: '直接接本次待确认',
      detail: `无需重填登记事项：确认后把旧页面留下的待确认请求 #${pendingRow?.id} 转为有效记录，原记录 #${rowId} 保持「已撤回」`,
      targetId: Number(pendingRow?.id ?? 0),
      doable: true,
      requiresReconfirmation: false,
    }
  } else if (withdrawal) {
    conflictSummary = `原记录 #${rowId} 已撤回，之后没有留下可接办的待确认请求；这笔登记需要重新登记并再次确认`
    proposal = {
      kind: 'redraft',
      label: '先重新登记',
      detail: `原记录已撤回，需按原字段重新登记并明确确认；旧页面不能再点击登记复活原记录`,
      targetId: rowId,
      doable: false,
      disabledReason: '需从登记入口重新填写并确认',
      requiresReconfirmation: true,
    }
  } else if (String(original.status) === '已确认') {
    conflictSummary = `原记录 #${rowId} 状态为「已确认」，没有待处理的撤回冲突`
    proposal = {
      kind: 'none',
      label: '无需接办',
      detail: '这条记录本身是有效结果',
      targetId: rowId,
      doable: false,
      requiresReconfirmation: false,
    }
  } else {
    conflictSummary = `原记录 #${rowId} 当前状态「${original.status}」，没有可接办的撤回冲突`
    proposal = {
      kind: 'none',
      label: '无需接办',
      detail: '这条记录没有与撤回冲突的后续提交',
      targetId: rowId,
      doable: false,
      requiresReconfirmation: false,
    }
  }

  return {
    ...base,
    ok: true,
    message: `已查到原记录 #${rowId} 的留痕`,
    found: true,
    recordId: rowId,
    current: original,
    currentVersion: Number(original.version) || 1,
    currentStatus: String(original.status),
    history,
    withdrawal,
    pending: pendingIsLive ? pending : null,
    resolved,
    conflict: Boolean(withdrawal),
    conflictSummary,
    proposal,
    resolution: resolved && resolved.resolution
      ? {
          choice: resolved.resolution.choice,
          status: resolved.resolution.status,
          id: Number(resolved.request_id ?? rowId),
          at: resolved.resolved_at ?? resolved.at,
        }
      : null,
  }
}

/**
 * 接班人在核对入口接办：直接确认旧页面留下的待确认请求，或者按原字段重新登记。
 * 不论哪种，都只保留一个有效结果，且不影响同一编号之外的其他白名单记录。
 */
export async function confirmTakeover(
  key: string,
  originalId: number | string,
  choice: 'adopt' | 'reconfirmation',
): Promise<ActionResult> {
  const meta = moduleMeta(key)
  const rows = listRows(key).map(normalizeRow)
  const original = resolveOriginal(key, rows, originalId)
  if (!original) {
    return { ok: false, message: `没有找到编号为「${originalId}」的${meta.entity}` }
  }
  const rowId = Number(original.id)
  const adoption = latestAdoption(key, rowId)
  if (adoption) {
    return { ok: false, message: `原记录 #${rowId} 的冲突已核对完成，只保留一个有效结果，无需重复接办` }
  }
  const pendingEvent = openEvents(key, rowId).find((event) => event.kind === 'stale-request') ?? null
  const pendingRow =
    pendingEvent?.request_id != null ? rows.find((row) => Number(row.id) === Number(pendingEvent.request_id)) ?? null : null

  if (choice === 'adopt') {
    if (!pendingEvent || !pendingRow || pendingRow.status !== '待确认' || pendingRow.record !== 'request') {
      return { ok: false, message: `原记录 #${rowId} 没有可直接接办的待确认请求，请先重新登记` }
    }
    // 先确认这笔请求，再让同一原记录下其余未处理的旧页面重复请求失效。
    const next = [...rows]
    const index = next.findIndex((row) => Number(row.id) === Number(pendingRow.id))
    next[index] = {
      ...next[index],
      status: '已确认',
      pending: false,
      abnormal: false,
      record: 'adopted',
      version: (Number(next[index].version) || 1) + 1,
    }
    saveRows(key, next)
    const event = appendEvent({
      module: key,
      row_id: rowId,
      link: rowLink(key, original),
      kind: 'adoption',
      action: choice,
      from_status: '待确认',
      to_status: '已确认',
      fields: pickFields(meta, pendingRow),
      fields_hash: hashFields(pickFields(meta, pendingRow)),
      actor: '接班人',
      at: now(),
      request_id: Number(pendingRow.id),
      origin_event_id: pendingEvent.id,
      status: 'resolved',
      resolved_at: now(),
      resolution: { choice, row_id: Number(pendingRow.id), status: '已确认' },
    })
    pendingEvent.status = 'resolved'
    pendingEvent.resolved_at = now()
    pendingEvent.resolution = { choice, row_id: Number(pendingRow.id), status: '已确认' }
    updateEvents(readEvents().map((item) => (item.id === pendingEvent.id ? pendingEvent : item)))
    supersedeRequests(key, rowId, choice)
    return { ok: true, message: `已接办旧页面留下的待确认请求，记录 #${pendingRow.id} 成为有效白名单；原记录 #${rowId} 保持已撤回` , requestId: Number(pendingRow.id), eventId: event.id }
  }

  // 重新登记：按原记录字段落一笔新的已确认记录，原撤回记录保持撤回。
  // 原字段不合法时以原字段为准，但字段值保持不变，由接班人决定是否改填。
  const source = pendingRow ?? original
  const values = pickFields(meta, source)
  const maxId = Math.max(0, ...rows.map((row) => Number(row.id) || 0))
  const newRow: EntryRow = {
    id: maxId + 1,
    ...values,
    status: '已确认',
    pending: false,
    abnormal: false,
    version: 1,
    record: 'adopted',
  }
  saveRows(key, [...rows, newRow])
  const event = appendEvent({
    module: key,
    row_id: rowId,
    link: rowLink(key, original),
    kind: 'adoption',
    action: 'reconfirmation',
    from_status: String(original.status),
    to_status: '已确认',
    fields: values,
    fields_hash: hashFields(values),
    actor: '接班人',
    at: now(),
    request_id: newRow.id,
    origin_event_id: pendingEvent?.id ?? latestWithdrawal(key, rowId)?.id,
    status: 'resolved',
    resolved_at: now(),
    resolution: { choice: 'reconfirmation', row_id: newRow.id, status: '已确认' },
  })
  supersedeRequests(key, rowId, choice)
  return { ok: true, message: `已重新登记并确认，记录 #${newRow.id} 成为有效白名单；原记录 #${rowId} 保持已撤回`, requestId: newRow.id, eventId: event.id }
}

export async function resetModule(key: string): Promise<PageResult> {
  await resetRows(key)
  if (typeof window !== 'undefined' && window.localStorage) {
    const remaining = readEvents().filter((event) => event.module !== key)
    updateEvents(remaining)
  }
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  const usable = listRows(key)
    .map(normalizeRow)
    // 旧页面留下的未接办请求只是复核依据，不作为有效白名单进入清单。
    .filter((row) => !(row.record === 'request' && row.status === '待确认'))
  for (const row of filterRows(usable, filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `﻿${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = (rows[meta.key] ?? []).map(normalizeRow)
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
