// 宿主准入层测试：确认 handleRequest 会把每个请求交给 DSH 的
// ctx.connection.requestRejection，并在它返回 401/403 时直接拒绝。
// 同时确认「宿主没提供 connection」时插件照常工作（退回自己的校验）。
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const implPath = pathToFileURL(path.join(__dirname, '..', 'lib', 'impl.js')).href
let failed = 0

function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`)
  if (!ok) failed += 1
}

function fakeRequest({ method = 'GET', url = '/dsh-session-porter/health', headers = {} } = {}) {
  const listeners = {}
  return {
    method,
    url,
    headers,
    socket: { remoteAddress: '127.0.0.1' },
    on(event, listener) {
      listeners[event] = listener
      if (event === 'end') listener()
    },
    removeListener() {},
  }
}

function fakeResponse() {
  const out = { status: 0, headers: null, body: '' }
  return {
    out,
    writeHead(status, headers) {
      out.status = status
      out.headers = headers || null
    },
    end(chunk) {
      if (chunk !== undefined) out.body += String(chunk)
    },
  }
}

async function call(ctx, request, peer) {
  const { handleRequest } = await import(implPath)
  const response = fakeResponse()
  await handleRequest(ctx, {}, request, response, peer)
  let parsed = null
  try {
    parsed = JSON.parse(response.out.body)
  } catch {
    parsed = null
  }
  return { status: response.out.status, body: parsed }
}

;(async () => {
  // 1) 宿主说 401 → 插件必须拒绝，且不进入业务分支。
  const ctx401 = {
    connection: {
      requestRejection: () => 401,
      admit: () => ({ peer: {} }),
    },
  }
  check('connection.requestRejection=401 → 401', (await call(ctx401, fakeRequest())).status, 401)

  // 2) 宿主说 403 → 403。
  const ctx403 = { connection: { requestRejection: () => 403 } }
  check('connection.requestRejection=403 → 403', (await call(ctx403, fakeRequest())).status, 403)

  // 3) 宿主放行 → 正常应答。
  const ctxOk = { connection: { requestRejection: () => undefined } }
  const ok = await call(ctxOk, fakeRequest())
  check('requestRejection=undefined → 200', ok.status, 200)
  check('health 载荷', ok.body && ok.body.ok, true)

  // 4) 走 admit 的旧形态：{ rejection: 401 }。
  const ctxAdmit = { connection: { admit: () => ({ rejection: 401 }) } }
  check('connection.admit={rejection:401} → 401', (await call(ctxAdmit, fakeRequest())).status, 401)

  // 5) 宿主没提供 connection：不等于拒绝，插件自己的校验接管（GET 直接放行）。
  const ctxNone = {}
  check('无 connection 服务 → 仍然 200', (await call(ctxNone, fakeRequest())).status, 200)

  // 6) 宿主抛异常：不能把请求搞成 500，按「未接入」处理。
  const ctxThrow = {
    connection: {
      requestRejection: () => {
        throw new Error('boom')
      },
    },
  }
  check('requestRejection 抛错 → 退回 200', (await call(ctxThrow, fakeRequest())).status, 200)

  // 7) 每次请求都要问一次宿主（不能缓存成常量）。
  let asked = 0
  const ctxCount = { connection: { requestRejection: () => { asked += 1; return undefined } } }
  await call(ctxCount, fakeRequest())
  await call(ctxCount, fakeRequest())
  check('两个请求 → 调用了两次 requestRejection', asked, 2)

  // 8) DSH 0.3.x：路由默认 auth required，宿主 Connection 已准入并把 Peer 交给处理器。
  //    有 Peer 就不该再重复认证（0.3 已删掉 requestRejection）。
  let askedWhenPeer = 0
  const ctxPeer = { connection: { requestRejection: () => { askedWhenPeer += 1; return 401 } } }
  const peerResult = await call(ctxPeer, fakeRequest(), { principal: 'peer-1' })
  check('0.3.x 已给 Peer → 200', peerResult.status, 200)
  check('0.3.x 已给 Peer → 不再调用 requestRejection', askedWhenPeer, 0)
  check('health stamp 升到 L5', peerResult.body && peerResult.body.stamp, 'L5')

  // 9) 0.3.x 的 connection.admit 形态：{ peer } 放行，{ rejection: 403 } 拒绝。
  const ctxAdmitPeer = { connection: { admit: () => ({ peer: { principal: 'p' } }) } }
  check('connection.admit={peer} → 200', (await call(ctxAdmitPeer, fakeRequest())).status, 200)
  const ctxAdmit403 = { connection: { admit: () => ({ rejection: 403 }) } }
  check('connection.admit={rejection:403} → 403', (await call(ctxAdmit403, fakeRequest())).status, 403)

  console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
})()
