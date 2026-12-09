// 端到端核对：两个标签页同时开着白名单页，甲撤回草稿，乙旧页仍点登记；
// 接班人从核对入口按原编号接办；导出清单核对有效结果只剩一个。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs'

const dist = '/workspace/frontend/dist'
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0]
  // 模块懒加载会请求不带扩展名的 /assets/<module>，按实际产物补全 .js 再下发。
  const assets = fs.readdirSync(path.join(dist, 'assets'))
  // 产物文件名形如 <module>-<hash>.js；页面里引用的是带 hash 的全名，技能直接命中。
  // 懒加载可能请求 /assets/<module>（不带扩展名），按前缀补全到实际文件。
  const resolved = url.startsWith('/assets/')
    ? '/assets/' + (assets.find((name) => name.startsWith(url.slice('/assets/'.length)) && name.endsWith('.js')) ?? url.slice('/assets/'.length))
    : url
  const file = path.join(dist, resolved.replace(/^\//, ''))
  if (!fs.existsSync(file)) {
    // 生产版的单页路由：/domain 等路径返回首页。
    if (!url.startsWith('/assets/') && !url.startsWith('/desk') && url !== '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))
      return
    }
    res.writeHead(404)
    res.end('missing')
    return
  }
  const type = resolved.endsWith('.js') ? 'text/javascript' : resolved.endsWith('.css') ? 'text/css' : 'text/html'
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(fs.readFileSync(file))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({
  executablePath: '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-sandbox'],
})
const context = await browser.newContext({ acceptDownloads: true })
const pageA = await context.newPage()
const pageB = await context.newPage()
const errors = []
for (const [name, page] of [['A', pageA], ['B', pageB]]) {
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

await pageA.goto(`${base}/domain`)
await pageA.waitForSelector('[data-testid="row-1"]')
await pageB.goto(`${base}/domain`)
await pageB.waitForSelector('[data-testid="row-1"]')

// 记录原编号（清单里的 id 就是它）
const originalId = 1
const originalStatus = await pageA.locator('[data-testid="row-1"]').getAttribute('data-status')
assert(originalStatus === '草稿', `原记录应为草稿，实际 ${originalStatus}`)

// 甲撤回第一条
await pageA.click('[data-testid="action-1-撤回记录"]')
await pageA.waitForSelector('[data-testid="row-1"][data-status="已撤回"]')
const aStatus = await pageA.locator('[data-testid="row-1"]').getAttribute('data-status')
assert(aStatus === '已撤回', `甲撤回后应为已撤回，实际 ${aStatus}`)

// 乙旧页不刷新，仍按当时看到的原记录点登记（不改选其他行）
await pageB.click('[data-testid="action-1-登记白名单"]')
await pageB.waitForSelector('[data-testid="notice"]')
const notice = await pageB.locator('[data-testid="notice"]').innerText()
assert(notice.includes('旧页面') || notice.includes('待确认'), `乙应看到旧的登记没有直接生效：${notice}`)
const bOriginal = await pageB.locator('[data-testid="row-1"]').getAttribute('data-status')
assert(bOriginal === '已撤回', `原记录不能被旧页复活，实际 ${bOriginal}`)

// 乙的旧页把这次请求显示为待确认请求，而不是已确认
const requestRow = pageB.locator('[data-testid^="row-"][data-record="request"]')
assert((await requestRow.count()) === 1, '旧页请求应有一条待确认记录')
const requestStatus = await requestRow.first().getAttribute('data-status')
assert(requestStatus === '待确认', `旧页请求应为待确认，实际 ${requestStatus}`)
const requestId = (await requestRow.first().getAttribute('data-testid')).replace('row-', '')
const requestBadge = await pageB.locator('[data-testid="request-badge"]').innerText()
assert(requestBadge.includes('未生效'), `请求应标记未生效：${requestBadge}`)

// 第一轮：重新打开白名单，下载清单，这条仍不能作为有效依据
const pageC = await context.newPage()
await pageC.goto(`${base}/domain`)
await pageC.waitForSelector('[data-testid="row-3"]')
const [downloadBefore] = await Promise.all([
  pageC.waitForEvent('download'),
  pageC.click('[data-testid="export"]'),
])
const before = await downloadBefore.path()
const beforeText = fs.readFileSync(before, 'utf8')
const beforeLines = beforeText.split('\n').filter((line) => line.trim() !== '')
// 原记录保持已撤回；旧页请求不进入可用清单
assert(beforeLines.some((line) => line.startsWith('"1"') && line.includes('"已撤回"')), '原记录应以已撤回留在清单')
assert(!beforeLines.some((line) => line.startsWith(`"${requestId}"`)), '旧页待确认请求不应进入可用清单')
// 独立已确认记录仍在
assert(beforeLines.some((line) => line.startsWith('"3"') && line.includes('"已确认"')), '正常已确认记录应可查')

// 乙用旧页反复点登记，不应重复取得资格 / 重复生成记录
await pageB.click('[data-testid="action-1-登记白名单"]')
await pageB.waitForTimeout(150)
const rowsAfterRepeat = await pageB.locator('[data-testid^="row-"]').count()
assert(rowsAfterRepeat === 4, `重复点击不应新增记录，实际行数 ${rowsAfterRepeat}`)

// 接班人从核对入口按原编号打开（不另外选择处理方式）
// 用原工作台下载的清单找到原编号：id 1
await pageC.click('[data-testid="open-inspect"]')
await pageC.fill('[data-testid="inspect-input"]', '1')
await pageC.click('[data-testid="inspect-query"]')
await pageC.waitForSelector('[data-testid="inspect-result"]')
const summary = await pageC.locator('[data-testid="conflict-summary"]').innerText()
assert(summary.includes('已撤回') && summary.includes('待确认'), `核对应看到原撤回及待确认：${summary}`)
const historyKinds = await pageC.locator('[data-testid^="history-"]').evaluateAll((nodes) =>
  nodes.map((node) => ({ kind: node.getAttribute('data-kind'), state: node.getAttribute('data-state') })),
)
assert(historyKinds.some((item) => item.kind === 'withdrawal'), '核对入口应能查到原撤回')
assert(historyKinds.some((item) => item.kind === 'stale-request' && item.state === 'open'), '核对入口应能查到乙后来的请求')
const proposalKind = await pageC.locator('[data-testid="inspect-proposal"]').getAttribute('data-kind')
assert(proposalKind === 'adopt', `应确认为「直接接本次待确认」，实际 ${proposalKind}`)
const proposalText = await pageC.locator('[data-testid="inspect-proposal"]').innerText()
assert(proposalText.includes('直接接本次待确认'), `接办方式应明确：${proposalText}`)

// 实际完成：直接接本次待确认
await pageC.click('[data-testid="adopt-pending"]')
await pageC.waitForSelector('[data-testid="inspect-proposal"][data-kind="fixed"]')
const fixed = await pageC.locator('[data-testid="inspect-proposal"]').innerText()
assert(fixed.includes('只保留一个有效结果'), `接办完成提示：${fixed}`)

// 回来重新打开白名单，再从工作台下载可用检查清单（新会话读同一 localStorage）
await pageC.goto(`${base}/domain`)
await pageC.waitForSelector('[data-testid="row-1"]')
const finalOriginal = await pageC.locator('[data-testid="row-1"]').getAttribute('data-status')
assert(finalOriginal === '已撤回', '交接后原记录应保持已撤回')
const adoptedRow = pageC.locator('[data-testid="row-' + requestId + '"]')
const adoptedStatus = await adoptedRow.getAttribute('data-status')
assert(adoptedStatus === '已确认', `接办后请求应变成明确确认的记录，实际 ${adoptedStatus}`)
const adoptedBadge = await pageC.locator('[data-testid="adopted-badge"]').innerText()
assert(adoptedBadge.includes('已接办确认'), `接办标记：${adoptedBadge}`)

const [downloadAfter] = await Promise.all([
  pageC.waitForEvent('download'),
  pageC.click('[data-testid="export"]'),
])
const after = await downloadAfter.path()
const afterText = fs.readFileSync(after, 'utf8')
const afterLines = afterText.split('\n').filter((line) => line.trim() !== '')
// 接办后的记录与原记录同一稿件标识（样例数据里为「跨域白名单样例1」）。
const confirmedForOriginal = afterLines.filter((line) => line.includes('跨域白名单样例1') && line.includes('"已确认"'))
assert(afterLines.filter((line) => line.startsWith(`"${requestId}"`)).length === 1, '只应有一个接办后的有效结果')
assert(confirmedForOriginal.length >= 1, '接办后的记录应作为有效依据出现在清单')
assert(afterLines.filter((line) => line.startsWith('"3"') && line.includes('"已确认"')).length === 1, '独立已确认记录仍在清单')
assert(!afterLines.some((line) => line.startsWith('"1"') && line.includes('"已确认"')), '原撤回记录不能变成已确认')

// 原撤回与乙后来的请求分别可查：历史里两条都在
const historyAfter = await pageC.locator('[data-testid^="history-"]').count()
// 通过核对入口再次查询
await pageC.click('[data-testid="open-inspect"]')
await pageC.fill('[data-testid="inspect-input"]', '1')
await pageC.click('[data-testid="inspect-query"]')
await pageC.waitForSelector('[data-testid="inspect-result"]')
const historyAfterKinds = await pageC.locator('[data-testid^="history-"]').evaluateAll((nodes) =>
  nodes.map((node) => ({ kind: node.getAttribute('data-kind'), state: node.getAttribute('data-state') })),
)
assert(historyAfterKinds.filter((item) => item.kind === 'withdrawal').length >= 1, '原撤回应可查')
assert(historyAfterKinds.filter((item) => item.kind === 'stale-request').length >= 1, '乙的请求应可查')
assert(historyAfterKinds.filter((item) => item.kind === 'adoption').length === 1, '应有一次明确确认')
assert(historyAfterKinds.some((item) => item.kind === 'stale-request' && item.state === 'resolved'), '乙的请求应标记为已接办')

// 再用原标签反复点登记，不能重复取得资格
await pageB.goto(`${base}/domain`)
await pageB.waitForSelector('[data-testid="row-1"]')
const beforeCount = await pageB.locator('[data-testid^="row-"]').count()
await pageB.click('[data-testid="action-1-登记白名单"]')
await pageB.waitForTimeout(150)
const afterCount = await pageB.locator('[data-testid^="row-"]').count()
assert(beforeCount === afterCount, `接办后旧页再点不应新增记录，${beforeCount} -> ${afterCount}`)
const finalNotice = await pageB.locator('[data-testid="notice"]').innerText()
assert(finalNotice.includes('已完成') || finalNotice.includes('核对入口'), `旧页再点应被拒绝：${finalNotice}`)

assert(errors.length === 0, `页面不应有脚本错误：${errors.join('; ')}`)

console.log(JSON.stringify({
  ok: true,
  originalId,
  requestId,
  beforeRows: beforeLines.length - 1,
  afterRows: afterLines.length - 1,
  history: historyAfterKinds,
  notice,
  finalNotice,
}, null, 2))

await browser.close()
server.close()
