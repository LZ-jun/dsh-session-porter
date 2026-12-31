# dsh-session-porter

DeepSeek Harness 插件：**一键把对话导出到你指定的目录，换台电脑再一键导回来**。

侧边栏左下角（余额上面）一排两个按钮 —— **导出** / **导入**，点开就能挑会话、挑目录、选要不要覆盖；
真正动手之前还有一道确认弹窗，防止手滑。默认导出目录指向 OneDrive 这类同步盘，于是「不同电脑用同一批对话」这件事只需要点两下。

<details>
<summary><b>English overview</b></summary>

A DeepSeek Harness (DSH) plugin that moves conversations between machines in two clicks. Two buttons
sit in the sidebar foot, above the balance chip: **Export** writes the sessions you pick to a folder
you choose (OneDrive, a network share, a USB stick — anything the host can write), and **Import** reads
that folder back on the other machine. Sessions are selected per-bundle, contentless sessions are
skipped, overwriting is a switch, and both actions go through a confirm dialog first.

Everything is local: the client half talks to the host half over one route
(`/dsh-session-porter/*`). On DSH 0.3+ the route keeps the carrier's default `auth: "required"`
policy, so the host's Connection layer runs Host/Origin source checks and browser-credential
authentication before the plugin handler, and passes the admitted peer to it as the third argument.
On DSH 0.2.x the plugin asks `connection.requestRejection` / `connection.admit` itself on every
request. No network calls, no telemetry, no third-party service.

`npm test` runs three dependency-free offline checks: `test/smoke-client.cjs` loads the client bundle
in a fake browser environment, calls its `apply()`, and renders the component once (the exact class of
failure that would otherwise take the whole Web UI down); `test/host-admission.cjs` covers admission
wiring for both host generations; `test/host-wiring.cjs` checks that `lib/host.js` forwards the
carrier-provided peer to the handler.

The rest of this document is in Chinese.

</details>

---

## 它做什么

### 导出

- 点左下角的 **导出**，弹窗里选会话（默认全选有内容的那些）、确认目录，再点一次确认。
- 每份会话在 `<导出目录>/sessions/session-<id>/` 下成为一个独立目录，里面是：

  | 文件 | 说明 |
  | --- | --- |
  | `session.v4.jsonl.zstd` | 原始会话日志（第几版就是 `v` 后面那个数字，未压缩时没有 `.zstd`） |
  | `meta.json` | 标题、工作目录、创建时间、preset、字节数、导出时间 |
  | `attachments/` | 这份会话引用到的附件（有才写） |

- 导出结束后会**清掉目录里已经变成空壳的旧会话目录**，所以同步盘里不会越积越多。
- 会话目录之外还会写两份清单：`dsh-session-porter.json`（标记这是 DSH 同步目录）和 `plugins.json`（见下）。

### 导入

- 点 **导入**，默认读同一个目录（也可以在设置里单独指定导入目录），列出对端有哪些会话、哪些这台机器已经有了。
- **覆盖**是开关：关着的时候同名会话会被跳过，开着才替换。
- 正在运行的会话会被**拒绝导入**（写了也会被这个进程覆盖，没有意义）。
- 空会话（从头到尾没有一句 `user`/`assistant` 消息的壳子）不扫描、不导出、不导入。

### 插件清单

设置里有一项 **导出插件列表**（默认勾选）。勾上时会在导出目录写一份 `plugins.json`，逐条记录：

`name` / `title` / `version` / `description` / `author` / `license` / `homepage` / `repository` / `keywords` /
`kind` / `installPath` / `installSource` / `profile` / `enabled`

它是给人看的，也是给新机器照着装的对照表 —— **只导出，不导入**。

## 安装

在插件市场（dshmarket）里搜 **dsh-session-porter** 直接安装，然后重启 DSH。

也可以把它当作本地 bundle 装进某个 profile（`dsh.bundle.patch` 指向仓库根的 `cordis.patch.yml`）。

要求：DSH 自带 Web UI，DSH `>=0.2.2-rc.1 <0.5.0-0`（0.2.x / 0.3.x / 0.4.x 都支持），Node ≥ 22（宿主侧要用 `zlib.zstdDecompressSync` 解会话日志）。

## 配置

插件自己的配置在 `<dsh home>/session-porter.json`（跟 `sessions/` 同级），也可以在设置面板里改：

```json
{
  "schema": "dsh-session-porter/v1",
  "exportDir": "C:\\Users\\<you>\\OneDrive\\DSH-Sessions",
  "importCwd": "",
  "includePlugins": true,
  "lastExportedAt": 1793383216210,
  "lastImportedAt": null
}
```

`importCwd` 留空就跟着 `exportDir` 走。从更早的版本（`session-sync.json`）升级上来的，旧配置会被只读地沿用。

## 界面

- 入口在 `sidebar.footer.action` 槽位，`order: -10`，排在余额插件那一行**上面**。
- 按钮没有底色，只有 1px 描边；配色直接跟随宿主深色主题（和余额插件同一套 `--dsw-alias-*` 取值）。
- 面板、弹窗、提示都锚在这个入口上，不会撑高侧边栏。

## 隐私与访问控制

- 只读本机会话日志与插件元数据，只往你选定的目录写文件。
- 没有任何外部请求：不联网、不上报。
- `plugins.json` 里只有元数据，不包含任何密钥或 token。

### HTTP 路由接入宿主准入层

插件的接口**只能由已通过 DSH 宿主准入的请求调用**，不同宿主版本走不同通道：

- **DSH 0.3+（当前新版）**：路由注册时不写 `auth`，按载体的默认策略即 `required`。宿主 Connection 层先做
  **Host / Origin 来源校验 + 浏览器凭据认证**，只把**已准入的 Peer** 作为处理器的第三个参数交进来：

  ```js
  handler(req, res, peer)   // peer 由载体准入后传入；未准入的请求根本到不了插件代码
  ```

  插件把这个 Peer 原样转交给 `handleRequest`，**有 Peer 就不再重复认证**。0.3 已移除
  `connection.requestRejection`，`connection.admit()` 仍可用作补充。
- **DSH 0.2.x**：路由没有载体级鉴权，插件对每个请求调用

  ```js
  const rejection = ctx.connection.requestRejection({ headers: req.headers }) // 401 | 403 | undefined
  ```

  返回 `401 / 403` 就拒绝；没有该方法的宿主退回 `connection.admit()` 的 `{ rejection }` 形态。
- **纵深防御**：所有写请求（POST）另外还要过插件自己的三重校验（自定义请求头 + 回环地址 + 同源 Origin）。
- 两种宿主下，浏览器里随便一个网页（哪怕能解析到 `127.0.0.1`）都调不动这里的接口。

`engines.dsh` 声明为 `>=0.2.2-rc.1 <0.5.0-0`：上界留到 0.5，0.3.x / 0.4.x 的候选版（如 `0.3.0-rc.4`、`0.4.0-rc.1`）都包含在内
——DSH 判定兼容性时带 `includePrerelease: true`。

### 侧栏布局（0.4.x）

DSH 0.4 的 footerActions 是 `display:flex` 的一行。插件会给它加 `flex-wrap: wrap`，让自己的入口
（`flex:1 0 100%`）占满单独一行，排在余额插件上面：这块 UI 成了文档流里的普通一行，会把上面的
会话列表自然往上挤，**不再浮在列表上** —— 不管列表滚到顶还是滚到底，都不会盖住会话、点不到。

之前试过给 0.4 的滚动容器加 44px `padding-bottom`，但那只在「外层滚到底、`listArea` 接管滚动」
时有效；滚回顶部时 `listArea` 又变回 `overflow-y:hidden`，padding 进不了被裁掉的可见区，所以顶部
会重新重叠 —— 现在改用自然流，和滚动状态无关。

更早的宿主（页面里没有 `data-sidebar-scrollport` / `data-sidebar-list-area`）仍然用悬浮条 +
给相邻滚动容器留 44px 的旧做法。窗口宽度变化（展开 / 收起侧栏）会重新测量；卸载时恢复原样。

## 已知边界

- 导入会重建会话日志，**不会**改动工作区里的文件；工作区路径对不上时，会话里的历史记录仍然完整，只是新消息会落在当前工作区。
- 同名会话 id 冲突时以「覆盖」开关为准，关着就跳过。
- 插件清单只导出不导入。

## 开发

```sh
npm test        # 跑全部测试
npm run test:client      # 加载 client bundle、调用 apply()、渲染一遍组件
npm run test:admission   # 校验每个请求都会过宿主准入层（0.2.x 两代通道 + 0.3.x Peer）
npm run test:wiring      # 校验 lib/host.js 把载体传来的 Peer 转交给处理器
```

仓库结构：

```
lib/host.js     # 很薄：注册 /dsh-session-porter 路由，按 mtime 热加载 impl.js
lib/impl.js     # 全部逻辑：扫描会话、导出、导入、插件清单
lib/client.js   # 侧边栏按钮、设置面板、确认弹窗
cordis.patch.yml
test/smoke-client.cjs
test/host-admission.cjs
test/host-wiring.cjs
```

## License

MIT © LZ-jun