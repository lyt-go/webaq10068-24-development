import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'

export const MODULE = 'domain'
export const ENTITY = '跨域白名单'
export const NAME = '跨域白名单'
export const OPERATION_TERM = "登记白名单"
export const FIELDS = ["域名", "通配范围", "协议限制", "稿件标识", "经手编辑", "登记日期", "备注"]
export const REQUIRED_FIELDS = ["域名", "通配范围", "协议限制"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"登记白名单": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}
export const CONFLICT_FIELD = "稿件标识"
export const REQUEST_MARK_FIELD = "稿件标识"

const VALID_PROTOCOLS = ['https', 'http', 'wss', 'ws', 'ftp', '*', 'none']

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  const warnings: string[] = []
  const domain = (values['域名'] || '').trim()
  if (domain && !/^(\*\.)?[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z][-a-zA-Z0-9]*)+$/.test(domain) && domain !== '*') {
    warnings.push('域名格式不合法')
  }
  const protocol = (values['协议限制'] || '').trim().toLowerCase()
  if (protocol && !VALID_PROTOCOLS.includes(protocol)) {
    warnings.push(`协议限制应为${VALID_PROTOCOLS.join(',')}之一`)
  }
  const docId = (values['稿件标识'] || '').trim()
  if (docId && !/^DOMN-\d{4}$/.test(docId)) {
    warnings.push('稿件标识格式应为DOMN-XXXX')
  }
  const rows = listRows(MODULE)
  const occupied = rows.some((row) => {
    const current = String(row['域名'] || '').trim()
    if (current !== domain) return false
    // 已撤回的记录和尚未接办的旧页面请求不占有效名额；接办过的有效记录才阻再次登记。
    if (row.status === '已撤回') return false
    if (row.record === 'request' && row.status === '待确认') return false
    return true
  })
  if (domain && occupied) {
    warnings.push(`域名"${domain}"已在白名单中`)
  }
  return missing.length ? missing : warnings
}

export function validateCrossModule(values: Record<string, string>): string[] {
  const issues: string[] = []
  const domainName = (values['域名'] || '').trim()
  if (domainName) {
    const redirects = listRows('redirect')
    if (redirects.length && redirects.some(row => {
      const url = String(row['起始URL'] || '')
      return url.includes(domainName)
    })) {
      issues.push(`域名"${domainName}"在重定向链模块中被引用`)
    }
    const protocs = listRows('protoc')
    if (protocs.length && protocs.some(row => {
      const url = String(row['请求URL'] || '')
      return url.includes(domainName)
    })) {
      issues.push(`域名"${domainName}"在协议检查模块中被引用`)
    }
  }
  return issues
}

export function aggregations(rows: EntryRow[]) {
  const protocolDist: Record<string, number> = {}
  let wildcardCount = 0
  let subdomainWildcardCount = 0
  for (const row of rows) {
    protocolDist[String(row['协议限制'] || '*')] = (protocolDist[String(row['协议限制'] || '*')] || 0) + 1
    const domain = String(row['域名'] || '')
    if (domain === '*') wildcardCount++
    else if (domain.startsWith('*.')) subdomainWildcardCount++
  }
  const confirmed = rows.filter(row => row.status === '已确认').length
  return {
    confirmedDomains: confirmed,
    uniqueDomains: new Set(rows.map(row => String(row['域名'] || ''))).size,
    wildcardCount,
    subdomainWildcardCount,
    protocolDistribution: protocolDist,
    domainSecurityScore: calcDomainSecurity(rows),
  }
}

function calcDomainSecurity(rows: EntryRow[]): number {
  if (!rows.length) return 0
  const confirms = rows.filter(row => row.status === '已确认').length
  const wildcards = rows.filter(row => String(row['域名'] || '') === '*').length
  const riskPenalty = wildcards * 5
  return Math.round(Math.max(0, (confirms / rows.length * 100) - riskPenalty))
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}聚合快照`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
    aggregations: aggregations(rows),
  }
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function detectAnomalies(rows: EntryRow[]): { rowId: number; message: string }[] {
  const anomalies: { rowId: number; message: string }[] = []
  for (const row of rows) {
    if (String(row['域名'] || '').trim() === '*') {
      anomalies.push({ rowId: Number(row.id), message: `白名单包含全域通配符*，存在安全风险` })
    }
    if (String(row['协议限制'] || '').trim().toLowerCase() === 'none') {
      anomalies.push({ rowId: Number(row.id), message: `域${row['域名']}无协议限制，可被任意协议访问` })
    }
  }
  return anomalies
}
