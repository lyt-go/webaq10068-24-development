// 首开性能对照：Chromium 禁用缓存，gzip 下发生产包，页面内置 450 条登记的白名单，
// 量「查询刚可用时」累计收到的脚本字节（gzip 压缩后的传输体积）。
import fs from 'node:fs'
import http from 'node:http'
import zlib from 'node:zlib'
import path from 'node:path'
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs'

const dist = process.argv[2] || '/workspace/frontend/dist'
const rounds = Number(process.argv[3] || 3)

// 450 条白名单：1 条草稿、1 条待确认、1 条已确认，其余分散在已确认/待确认。
function buildSeed() {
  const rows = []
  const base = [
    ['白名单样例1', 'DOMN-0001', '2026-09-01'],
    ['白名单样例2', 'DOMN-0002', '2026-09-02'],
    ['白名单样例3', 'DOMN-0003', '2026-09-03'],
  ]
  for (let i = 1; i <= 3; i++) {
    const [domain, doc, date] = base[i - 1]
    rows.push({
      id: i,
      status: ['草稿', '待确认', '已确认'][i - 1],
      pending: i < 3,
      abnormal: i === 2,
      域名: domain,
      通配范围: domain,
      协议限制: domain,
      稿件标识: doc,
      经手编辑: '王琳',
      登记日期: date,
      备注: domain,
      version: 1,
    })
  }
  for (let i = 4; i <= 450; i++) {
    const domain = `edge${String(i).padStart(3, '0')}.northgate.example`
    rows.push({
      id: i,
      status: i % 5 ? '已确认' : '待确认',
      pending: i % 5 === 0,
      abnormal: false,
      域名: domain,
      通配范围: domain,
      协议限制: 'https',
      稿件标识: `DOMN-${String(i).padStart(4, '0')}`,
      经手编辑: '李楠',
      登记日期: '2026-10-01',
      备注: '批量导入',
      version: 1,
    })
  }
  return JSON.stringify({ domain: rows, filtr: [], script: [] })
}

const seedText = buildSeed()

function readAsset(urlPath) {
  const file = path.join(dist, urlPath.replace(/^\//, ''))
  if (!fs.existsSync(file)) return null
  return fs.readFileSync(file)
}

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0]
  if (!url.startsWith('/assets/') && !url.startsWith('/desk') && url !== '/index.html') {
    // 生产版单页路由：/domain 等路径返回首页，并先把 450 条登记放进 localStorage。
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
    const boot = `<script>localStorage.setItem('script-guard-desk:entries', ${JSON.stringify(seedText)})</script>`
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(html.replace('<head>', '<head>' + boot))
    return
  }
  // 懒加载可能请求不带扩展名的 /assets/<module>，按产物名前缀补全。
  const assets = fs.readdirSync(path.join(dist, 'assets'))
  const resolved = url.startsWith('/assets/')
    ? '/assets/' + (assets.find((name) => name.startsWith(url.slice('/assets/'.length)) && name.endsWith('.js')) ?? url.slice('/assets/'.length))
    : url
  const body = readAsset(resolved)
  if (!body) {
    res.writeHead(404, { 'cache-control': 'no-store' })
    res.end('missing')
    return
  }
  const type = resolved.endsWith('.js') ? 'text/javascript' : resolved.endsWith('.css') ? 'text/css' : 'application/octet-stream'
  const gz = zlib.gzipSync(body, { level: 9 })
  res.writeHead(200, {
    'content-type': type,
    'content-encoding': 'gzip',
    'cache-control': 'no-store',
    'content-length': String(gz.length),
  })
  res.end(gz)
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const browser = await chromium.launch({
  executablePath: '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-sandbox'],
})

const reports = []
for (let round = 0; round < rounds; round++) {
  const context = await browser.newContext({})
  // 禁用缓存：每次新会话，服务端也不发缓存头。
  const page = await context.newPage()
  const scripts = new Map()
  const started = Date.now()
  page.on('response', (response) => {
    const url = response.url()
    if (!/\.js(?:$|\?)/.test(url)) return
    if (response.status() !== 200) return
    const size = Number(response.headers()['content-length'] || 0)
    if (size) scripts.set(url, size)
  })
  await page.goto(`http://127.0.0.1:${port}/domain`, { waitUntil: 'domcontentloaded' })
  // 查询可用：白名单页出现查询按钮，且 450 条记录已经可查。
  await page.waitForSelector('[data-module="domain"] [data-testid="query"]', { timeout: 15000 })
  const count = await page.locator('[data-module="domain"] [data-testid^="row-"]').count()
  const readyMs = Date.now() - started
  const total = [...scripts.values()].reduce((sum, size) => sum + size, 0)
  reports.push({
    round: round + 1,
    scripts: [...scripts.entries()].map(([url, size]) => ({
      url: url.replace(/^.*\/assets\//, 'assets/'),
      gzipBytes: size,
    })),
    total,
    rowCount: count,
    readyMs,
  })
  await context.close()
}

console.log(JSON.stringify(reports, null, 2))
await browser.close()
server.close()
