# CatPop 安全说明

## Manifest 权限

| 声明 | 用途与范围 |
| --- | --- |
| `storage` | 保存计时、设置和诊断日志，跨 Worker 回收恢复当前提醒。持久存储限制给可信扩展上下文。 |
| `tabs` | 读取当前活动标签页的 URL，判断是否为计时白名单、注入排除或受限页面，并比对内容脚本发送者。仅依靠用户点击后授予的 `activeTab` 无法持续覆盖跨标签页自动提醒。 |
| `content_scripts.matches` | 在用户允许的 HTTP 和 HTTPS 网站顶层文档接收页面可见性变化、发送心跳和显示提醒。浏览器站点访问设置可进一步收窄范围。 |
| `content_scripts.exclude_matches` | 在列出的登录、邮件与支付站点跳过注入。该清单覆盖具体域名和子域名，其他敏感站点仍可能匹配通用注入规则。 |
| `optional_host_permissions` | 用户启用在线备用图时才请求 CATAAS 单一 HTTPS 来源。实际请求端点固定为 `/cat`。 |

权限声明仍允许读取标签页 URL。代码只查询当前活动标签页，并在消息验证中使用浏览器提供的发送者信息。浏览器默认禁止扩展注入部分内部页面或扩展商店。[Chrome Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs) · [Chrome Content Scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)

## 消息与资源

- Worker 首先验证扩展 ID、发送者 URL、来源、文档生命周期与帧，再检查消息类型和字段。工具栏控制面板拥有查询、暂停、召唤、清零、清日志和切换在线设置的权限。
- 网页脚本只可报告心跳、离开、处理已授予的提醒和取图。清零或延迟需要前台活动标签页、同一个顶层文档、当前提醒令牌和符合条件的自动或手动提醒。内容脚本还检查按钮事件是否为浏览器可信事件。
- 扩展页 CSP 限制本地脚本和样式、禁用对象和嵌入，并将连接限制到扩展自身和 CATAAS。面板只索引扩展包内 `cats/` 顶层图片的文件名，后台读取图像，网页脚本用 canvas 绘制字节。正式 manifest 无 `web_accessible_resources`，本地猫图无需公开 URL。
- Chrome 130 起支持 `use_dynamic_url`。本项目的可选兼容性夹具在 Playwright Chromium 161 中验证动态 URL 能在声明站点载入，静态 ID URL 和名单外站点不能加载该图片。本版正式扩展无需依赖这项机制。[Chrome WAR 文档](https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources) · [Chromium 130 公告](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/Nr3QNKFv74c)

## 已知边界

- 封闭 Shadow DOM 隐藏提醒内部节点。宿主网页可以观察宿主元素、修改布局或反复移除它。扩展最多自动恢复一次，用户仍可再次手动召唤。
- 浏览器进程或 Worker 在保存前中止时，可能损失最近一个检查点之后的累计时间。异常时间跳变和休眠期间的长间隔会舍弃。
- 在线服务可以暂时不可用、改变响应或提供非预期内容。扩展限制格式、响应大小和绘制尺寸，图片解码仍依赖浏览器。
- Playwright 侧载测试使用其提供的 Chromium。Chrome 和 Edge 商用版本的手工安装、真实权限对话框、操作系统休眠和长时间内存压力需要额外验证。[Playwright 扩展测试文档](https://playwright.dev/docs/chrome-extensions)

## 报告安全问题

可在项目的 GitHub Security 页面尝试私下提交漏洞报告。若仓库尚未开启私密报告，请通过 GitHub 联系维护者索取私下报告渠道。请附上扩展版本、浏览器与操作系统版本、复现条件和影响范围，先移除诊断材料里的敏感数据。[Browser-Catpop Security](https://github.com/Lyra-Q-0103/Browser-Catpop/security)
