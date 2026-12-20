// 宿主入口接线测试：确认 lib/host.js 注册的处理器会把 DSH 0.3.x 传入的第三个参数
// （已准入的 Peer）转交给 impl.handleRequest，而不是丢掉。
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let failed = 0
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`)
  if (!ok) failed += 1
}

function fakeRequest() {
  return {
    method: 'GET',
    url: '/dsh-session-porter/health',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    on() {},
    removeListener() {},
  }
}

function fakeResponse() {
  const out = { status: 0, body: '' }
  return {
    out,
    writeHead(status) {
      out.status = status
    },
    end(chunk) {
      if (chunk !== undefined) out.body += String(chunk)
    },
  }
}

;(async () => {
  const host = await import(pathToFileURL(path.join(__dirname, '..', 'lib', 'host.js')).href)
  let route = null
  const registrations = []
  const ctx = {
    get() {
      return undefined
    },
    inject(deps, run) {
      run({ webServer: { register(r) { route = r; return () => {} } } })
    },
    on() {},
  }
  host.apply(ctx, {})
  check('apply() 注册了一条路由', route !== null, true)
  check('path 是 /dsh-session-porter', route && route.path, '/dsh-session-porter')
  check('kind 是 prefix', route && route.kind, 'prefix')
  registrations.push(route)

  // 0.3.x 形态：处理器带第三个参数 peer（宿主已准入）。
  const res1 = fakeResponse()
  await route.handler(fakeRequest(), res1, { principal: 'browser-peer' })
  let body1 = null
  try { body1 = JSON.parse(res1.out.body) } catch { body1 = null }
  check('带 Peer 调用 → 200', res1.out.status, 200)
  check('带 Peer 调用 → stamp L5', body1 && body1.stamp, 'L5')

  // 0.2.x 形态：只有两个参数，没 Peer；context 没提供 connection → 走自己的校验。
  const res2 = fakeResponse()
  await route.handler(fakeRequest(), res2)
  let body2 = null
  try { body2 = JSON.parse(res2.out.body) } catch { body2 = null }
  check('不带 Peer 调用（0.2.x 形态）→ 200', res2.out.status, 200)

  console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
})().catch((error) => {
  console.error('FAIL', error)
  process.exit(1)
})
