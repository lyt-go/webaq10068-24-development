// 端到端核对（另一条路径）：原记录被撤回后没有留下待确认请求时，
// 核对入口第一次打开只能说明「需重新登记」，不能把撤回说成已有可直接确认的待办。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs'

const dist = '/workspace/frontend/dist'
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0]
  const assets = fs.readdirSync(path.join(dist, 'assets'))
  const resolved = url.startsWith('/assets/')
    ? '/assets/' + (assets.find((name) => name.startsWith(url.slice('/assets/'.length)) && name.endsWith('.js')) ?? url.slice('/assets/'.length))
    : url
  const file = path.join(dist, resolved.replace(/^\//, ''))
  if (!fs.existsSync(file)) {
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
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

await page.goto(`${base}/domain`)
await page.waitForSelector('[data-testid="row-1"]')
await page.click('[data-testid="action-1-撤回记录"]')
await page.waitForSelector('[data-testid="row-1"][data-status="已撤回"]')

// 核对入口第一次打开：只有撤回，没有待确认请求
await page.click('[data-testid="open-inspect"]')
await page.fill('[data-testid="inspect-input"]', '1')
await page.click('[data-testid="inspect-query"]')
await page.waitForSelector('[data-testid="inspect-result"]')
const kind = await page.locator('[data-testid="inspect-proposal"]').getAttribute('data-kind')
assert(kind === 'redraft', `没有待确认请求时应提示重新登记，实际 ${kind}`)
const text = await page.locator('[data-testid="inspect-proposal"]').innerText()
assert(text.includes('重新登记'), `应明确要求重新登记：${text}`)
assert(!text.includes('直接接本次待确认'), '不能把撤回说成已有可直接确认的待办')
const historyKinds = await page.locator('[data-testid^="history-"]').evaluateAll((nodes) =>
  nodes.map((node) => node.getAttribute('data-kind')),
)
assert(historyKinds.filter((item) => item === 'withdrawal').length === 1, '应能看到原撤回')

// 按原字段重新登记并确认
await page.click('[data-testid="confirm-redraft"]')
await page.waitForSelector('[data-testid="inspect-proposal"][data-kind="fixed"]')
const fixed = await page.locator('[data-testid="inspect-proposal"]').innerText()
assert(fixed.includes('只保留一个有效结果'), `应只保留一个有效结果：${fixed}`)

// 重新打开列表：原记录保持已撤回，新记录是明确确认
await page.goto(`${base}/domain`)
await page.waitForSelector('[data-testid="row-1"]')
assert((await page.locator('[data-testid="row-1"]').getAttribute('data-status')) === '已撤回', '原记录应保持已撤回')
const adopted = page.locator('[data-testid^="row-"][data-record="adopted"]')
assert((await adopted.count()) === 1, '应只有一条接办后的记录')
assert((await adopted.first().getAttribute('data-status')) === '已确认', '接办记录应为已确认')

// 下载清单：原撤回不出现为有效，新记录出现为已确认，独立记录仍在
const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="export"]')])
const content = fs.readFileSync(await download.path(), 'utf8')
const lines = content.split('\n').filter((line) => line.trim() !== '')
assert(lines.some((line) => line.startsWith('"1"') && line.includes('"已撤回"')), '原记录应留作已撤回')
assert(lines.filter((line) => line.includes('"已确认"')).length === 2, '应只有接办记录与原正常记录两个已确认')
assert(lines.some((line) => line.startsWith('"3"') && line.includes('"已确认"')), '独立已确认记录应可查')

assert(errors.length === 0, `页面不应有脚本错误：${errors.join('; ')}`)
console.log(JSON.stringify({ ok: true, initialProposal: kind, history: historyKinds }, null, 2))
await browser.close()
server.close()
