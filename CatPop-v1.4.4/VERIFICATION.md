# v1.4 系列变更与验证报告

## v1.4.4 在线优先模式

- 在线猫图不再只在本地图库为空时可用。工具栏现在提供「本地优先」和「在线优先」两种提醒来源。在线优先会先请求 CATAAS，在网络失败、超时或响应不可用时回退到本地图。
- 有本地图的在线优先用例在 Chromium 和 Edge 159 中通过。断网模拟也通过，确认会回退到本地图。已有在线开关仍默认关闭。
- Vitest 25 项通过，Chromium 完整端到端 12/12 通过，Edge 在线相关用例 2/2 通过，v1.3.1 模拟基线 4/4 通过，ESLint 通过。

## v1.4.3 在线猫图

- 日志中的「已启用在线备用猫图」只确认了设置。提醒取图现在区分未联网、未授权、网页失焦、超时、连接失败和无效响应。工具栏开关启用后提供独立在线预览。
- CATAAS 实际返回了两种图片响应。Windows 命令行验证得到原尺寸端点 HTTP 200 PNG 和固定尺寸端点 HTTP 200 JPEG。随后在隔离 Edge 159 配置中用预授测试权限向正式端点发出真实请求，成功显示工具栏预览，并在本地图库为空的严格 CSP 页面绘制在线备用图。正式扩展仍按原有流程申请可选权限。
- Vitest 22 项通过，ESLint 通过。Chromium 完整套件 11 项通过。增强的在线用例随后在 Chromium 和 Edge 分别复跑通过，覆盖短暂失焦后的有限重试、模拟断网提示、预览和关闭开关。
- 原配置中的网络路径和真实权限对话框未改动，使用者须重新加载扩展再验证。CATAAS 仍是唯一外部来源。

## v1.4.2 关面板计时与本地猫图

- v1.4.1 在 Edge 159 中复现两项失败。窗口 API 报告失焦时，关着面板的活动网页无法累计到提醒阈值。采用自定义文件名的图片能由扩展读取，但不会被只尝试编号文件的旧图库选中。
- v1.4.2 在窗口 API 报告失焦时核实当前顶层内容脚本的可见性和文档焦点。窗口最小化时直接停表。取图支持面板刷新的本地索引和预置索引，同时保留历史编号规则。
- Edge 159 通过 10 项端到端用例。使用原始 JPEG 的用例全程未打开面板，验证模拟最小化时停表、恢复后自动计时到阈值并真正绘制猫图。原生工具栏弹窗在无头 Edge 中报告隐藏并自动关闭，该单项跳过。Playwright Chromium 161 的 11 项用例全部通过，包括原生工具栏弹窗。另有 Vitest 21 项、原版模拟基线 4 项通过，ESLint 静态检查通过。
- 单独用 Edge 159 隔离配置加载已更新的原安装目录，在真实窗口焦点字段下，从预置的 597 秒累计值出发，关着面板达到正式 600 秒阈值，并在严格 CSP 页面绘制原始 JPEG。
- 发布用源码 ZIP 不包含个人照片。工作区内从原路径加载的副本预置现有照片文件名，升级后无需打开面板即可用于自动提醒。Edge 实测使用隔离配置，日常浏览窗口需重新加载扩展并刷新页面。

本次变更涉及 `background.js`、`content.js`、`images.js`、`cat-library.js`、`popup.js`、`popup.html`、`cats/index.json`、图库说明、扩展和开发包版本、ESLint、Vitest、Playwright 及文档。下面保留前两次交付的记录。

## v1.4.1 工具栏计时修复

Windows 上用 Playwright Chromium 161 打开真实工具栏弹窗，并用测试夹具模拟浏览器窗口焦点字段变为 `false`。v1.4.0 在该场景停表。浏览器实际提供的弹窗消息缺少可选的 `documentId`，而旧版后台因此拒绝弹窗连接。v1.4.1 接受经过扩展 ID、来源、精确面板 URL 和无普通标签页校验的工具栏连接，仍要求消息与连接的文档字段匹配（两者均缺省时也可匹配）。

新增用例连续 3 次通过，并验证普通标签页中的面板无法接管计时，以及模拟最小化时停表。完整复跑结果为 Playwright 10/10、Vitest 21/21、v1.3.1 模拟基线 4/4，ESLint 通过。商用 Edge 和 Chrome 的原生窗口焦点行为未在本次修复中手动验证。[Chrome MessageSender 文档](https://developer.chrome.com/docs/extensions/reference/api/runtime#type-MessageSender)

本次更新修改 `background.js`、`manifest.json`、`popup.html`、`package.json`、`package-lock.json`、`tests/e2e/extension.spec.js`、`CHANGELOG.md`、`README.md`、`README.txt` 和本报告。工作区沿用原扩展目录名，v1.4.1 安装包包含带新版本号的目录。下面保留 v1.4.0 初次交付时的说明与测试记录。

## v1.4.0 开发依据

以工作区内完整的 `CatPop-v1.3.1/CatPop-v1.3.1` 为基线，在独立目录交付 v1.4.0。根目录中的 v1.2 文件和两份历史版本保留供比对。附带的聊天记录用于理解项目历史与设计讨论。在线功能采用本次确认的规则，默认关闭且仅允许已授权的 CATAAS 备用请求。

## 变更文件

| 文件 | 变更 |
| --- | --- |
| `manifest.json` | 更新版本、设置 Chromium 最低版本、声明可选单站点权限、收紧 CSP 和注入范围、移除公开资源声明。 |
| `config.js` | 使用完整计时白名单域名，保留原计时阈值和提示文案。 |
| `background.js` | 复用串行后台计时；校验发送文档、活动窗口和提醒；保存批量检查点与会话提醒；限制并取消可选取图。 |
| `policy.js`、`images.js` | 新增域名和消息策略、旧数据校验迁移、离线图库读取与唯一在线备用通道。 |
| `content.js` | 封闭 Shadow DOM、有限宿主恢复、可信按钮事件、图片 canvas 绘制与旧上下文清理。 |
| `popup.html`、`popup.css`、`popup.js` | 保留原面板样式，加入带隐私提示的在线开关；处理面板刷新与操作之间的竞争。 |
| `package.json`、`package-lock.json`、`.gitignore`、`eslint.config.js` | 增加开发依赖锁、测试与 lint 命令，以及生成文件忽略项。 |
| `vitest.config.js`、`playwright.config.js` | 隔离单测和浏览器测试目录。 |
| `tests/baseline-v131.cjs`、`tests/unit/policy.test.js`、`tests/unit/images.test.js`、`tests/e2e/extension.spec.js` | 增加原版模拟基线、新版单测和 Chromium 扩展端到端测试。 |
| `.github/workflows/ci.yml` | GitHub Actions 在推送和拉取请求上运行 ESLint、Vitest 和 Chromium 测试。 |
| `README.txt`、`README.md`、`PRIVACY.md`、`SECURITY.md`、`CHANGELOG.md`、`VERIFICATION.md` | 安装升级、隐私、权限、风险和实测记录。 |

安装用图标和 `cats/放这里.txt` 沿用 v1.3.1。

## 实际运行

Windows 上使用 Node.js 25.8.1、Vitest 4.1.12、Playwright 1.66.1 及其 Chromium 161.0.8219.4。

| 命令 | 实际结果 | 验证范围 |
| --- | --- | --- |
| `npm run test:baseline` | 4/4 通过 | 对未修改的 v1.3.1 后台运行模拟浏览器 API，覆盖计时、暂停、禁计时、迁移和提醒。 |
| `npm test` | 21/21 通过 | 域名边界、消息权限、损坏状态、旧数据、心跳间隔、图像约束与网络请求参数。 |
| `npm run test:e2e` | 9/9 通过 | 默认离线、封闭 Shadow DOM、宿主移除恢复、可信点击、严格 CSP、本地图访问、白名单和安全排除、阈值与延迟、浏览器重启、批量存储、Worker 回收、旧记录迁移及动态资源夹具。 |
| `npm run lint` | 通过 | ESLint 静态检查。 |
| `npm audit --audit-level=moderate` | npm 报告 0 个已知漏洞 | 当前锁文件的依赖审计。 |

浏览器端到端测试模拟真实联网通道的 CATAAS 响应和原生授权对话框，执行了实际的开关、后台逻辑和画布显示。实际向 CATAAS 发出的 HEAD 验证在 Windows TLS 证书吊销检查阶段失败，端点用途依据服务文档。扩展重载用例验证旧提醒退出，再用相同目录和配置文件重启测试浏览器，验证旧格式记录迁移。[CATAAS 接口说明](https://cataas.com/#api)

## 仅静态核对或待验证

- 已核对 Manifest 权限、CSP 指令、无网页可访问资源、固定外部端点与生产依赖为空，并确认 CI 使用只读仓库权限。GitHub Actions 尚未远程运行。
- 商用 Chrome 和 Edge 的手动安装及真实授权提示、最早支持版本、系统休眠、持续满 600 秒实测和长时间内存测试仍待验证。端到端自动提醒将测试副本的阈值缩短到 2 秒。
- 进程异常停止可能损失最近一个保存周期的进度。页面可以观察或反复移除提醒宿主，封闭 Shadow DOM 只隐藏内部节点。默认安全排除覆盖列出的站点。完整域名策略下，其他地区站点可按需加入计时白名单。
- 获准联网时，第三方仍可看到 IP 地址等网络元数据，服务响应可变。扩展回退到电子猫。有关权限边界和兼容性来源见 [SECURITY.md](SECURITY.md)。

本地交付，未创建 GitHub Release 或推送分支。
