# CatPop 猫口普查

CatPop 每累计 10 分钟前台网页浏览时间，就叫一只猫来提醒你休息。工具栏面板保留暂停、清零、手动召唤、实时进度和调试日志。v1.4.4 默认离线运行。

## 安装与升级

1. Chrome 打开 `chrome://extensions/`，Edge 打开 `edge://extensions/`，开启开发者模式。
2. 初次安装时点「加载解压缩的扩展」，选择含 `manifest.json` 的 CatPop 目录。
3. 若已安装旧版，先备份，然后将新版运行文件复制到原扩展目录。保留 `cats/` 里的自有图片，在扩展管理页点「重新加载」。原路径和原浏览器配置文件有助于沿用扩展 ID 与本地数据。若改用新目录，请禁用旧版并核对扩展 ID。
4. 刷新已打开的网页，将 CatPop 固定到工具栏。

本版需要 Chromium 106 或更新版本。实测环境见 [VERIFICATION.md](VERIFICATION.md)。

## 计时与猫图

- 前台窗口内当前活动的 HTTP 或 HTTPS 网页计时。网页与工具栏面板共用后台计时。换页保持全局累计，切换窗口、休眠和失焦造成的间隔不补算。
- 点击「再看10分钟」保留累计值。达到阈值时，延迟结束后的下一次有效心跳重新显示提醒。手动召唤保持累计值，提醒内仍可清零或延迟。
- 将自己的图片放到 `cats/` 顶层。支持 JPG、JPEG、PNG、WebP、GIF、AVIF 和 BMP。新增自定义文件名后打开一次工具栏面板，扩展会更新本地文件名索引。也可在 `cats/index.json` 中预填文件名数组，例如 `["我的猫.jpg"]`。旧式 `cat1.jpg` 至 `cat30.jpg` 继续自动可用。GIF 显示静态画面。
- 在工具栏启用「在线猫图」并授予单站点权限后，可以选「本地优先」或「在线优先」。本地优先在本地图片不可用时联网。在线优先每次提醒先从 `cataas.com` 取一张，取图失败时回退到本地图。「试一张在线猫图」可以随时预览。关闭开关会停止后续取图并撤回权限。联网细节见 [PRIVACY.md](PRIVACY.md)。
- 计时白名单在 `config.js` 的 `TIMING_WHITELIST` 中，使用完整域名，可包含子域名。安全注入排除在 `manifest.json` 的 `content_scripts[0].exclude_matches` 中，匹配的网站无法手动召唤。修改后重新加载扩展并刷新网页。
- 累计值在活动计时期间约每 10 秒保存，并在关键操作或收到离开前台事件时保存。浏览器进程异常退出或 Worker 在下一次写入前被终止时，最近一个保存周期内的进度可能丢失。

## 开发

运行时是原生 MV3、JavaScript、HTML 和 CSS。自动化工具只用于开发。推荐 Node.js 24。

```sh
npm ci
npm run lint
npm test
npx playwright install --no-shell chromium
npm run test:e2e
```

Linux CI 使用 `npx playwright install --with-deps --no-shell chromium`。Playwright 会复制扩展到临时目录，使用独立浏览器配置。自动提醒用例只在夹具里把阈值缩短到 2 秒。若同时持有历史源码，可用 `npm run test:baseline` 回放未修改的 v1.3.1，默认读取相邻的 `CatPop-v1.3.1/CatPop-v1.3.1`，也可通过 `CATPOP_BASELINE_DIR` 指定。

提交到 Browser-Catpop 仓库时，将本目录内容置于仓库根目录，以启用其中的 GitHub Actions 工作流。加载解压扩展无需运行 npm 命令。
