/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  /** 落盘版本：另一个标签页改过之后，旧页面手里的版本就对不上了。 */
  version?: number
  /** 普通记录为空；旧页面冲突留下的待确认请求标 request，经核对入口接办后标 adopted。 */
  record?: 'request' | 'adopted'
  /** 待确认请求对应的原记录编号。 */
  original_id?: number
  [field: string]: string | number | boolean | undefined
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type AuditEventKind = 'withdrawal' | 'stale-request' | 'adoption'

/** 围绕原记录编号留下的一次办理痕迹：撤回、旧页面请求、接班人的确认。 */
export type AuditEvent = {
  id: number
  module: string
  /** 原记录编号（不随请求行变化）。 */
  row_id: number
  /** 原记录上的稿件标识，页面展示用。 */
  link: string
  kind: AuditEventKind
  action: string
  from_status: string
  to_status: string
  fields: Record<string, string>
  fields_hash: string
  actor: string
  at: string
  /** 旧页面请求 / 接办确认对应的记录编号。 */
  request_id?: number
  /** 这一笔请求指向的原撤回事件；接办确认指向的待确认请求事件。 */
  origin_event_id?: number
  status: 'open' | 'resolved' | 'superseded'
  resolved_at?: string
  resolution?: { choice: 'reconfirmation' | 'adopt'; row_id: number; status: string }
}

export type InspectProposal = {
  kind: 'adopt' | 'redraft' | 'fixed' | 'none'
  label: string
  detail: string
  targetId: number
  doable: boolean
  disabledReason?: string
  requiresReconfirmation: boolean
}

export type InspectResult = {
  ok: boolean
  message: string
  moduleKey: string
  fields: string[]
  recordId: number
  input: string
  found: boolean
  current?: EntryRow | null
  currentVersion: number
  currentStatus: string
  /** 原记录上可核对的全部留痕，含撤回、后续提交、接管结果。 */
  history: AuditEvent[]
  withdrawal?: AuditEvent | null
  pending?: AuditEvent | null
  resolved?: AuditEvent | null
  conflict: boolean
  conflictSummary: string
  proposal: InspectProposal
  resolution?: {
    choice: 'reconfirmation' | 'adopt'
    status: string
    id: number
    at: string
  } | null
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
  /** 旧页面提交撞上已落盘撤回时，这次请求留下的待确认请求编号。 */
  requestId?: number
  eventId?: number
  conflict?: { reason: string; expectedStatus: string; actualStatus: string; expectedVersion: number; actualVersion: number }
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
