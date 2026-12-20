# 账号保活 · 统一管理（dsh-account-keeper）v0.3

## 用户要求（2026-12-17）
"再做一个插件，各个平台以及视频平台不能掉登陆，而且还能统一管理的，在设置里面能查看显示管理，就像那个免费签到领各个ai的免费额度那样的。"

## 做了什么
- **设置里新增一页「账号保活」**（`settings.section` id=`account-keeper`）。
> **v0.2 修订（用户 2026-12-17）：AI 免费额度不需要，使用别人的插件即可 → 删掉 AI 免费额度组（6 个平台）与签到/额度按钮；本插件只管视频平台与阅读/写作平台的登录保活。**

- 列了两组平台（共 12 个内置，可再加自定义）：
  - 视频平台：哔哩哔哩、小红书、抖音、快手；
  - 阅读平台：番茄/番茄作家助手、七猫、QQ阅读/阅文、起点、晋江、知乎、掌阅、百度小说；
- 每个平台一行：状态胶囊（在线 / 需重新登录 / 待确认 / 未绑定）、上次检查、上次保活、Cookie 尾号、最近说明；按钮：检查、保活、打开主页、重新登录、移除；未绑定的点「**登录并自动绑定**」，旧的手动粘贴保留为备用。
- 顶部：已绑定/在线/需重新登录统计；全部检查、全部保活；自动保活开关 + 间隔小时数（默认 12 小时，后台每 30 分钟看一次哪些到期）。
- Host 工具 `account_keeper`（与 UI 同一套操作）：list / login_start / login_status / login_cancel / add / remove / check / keepalive / set_auto / add_custom。
- 数据：`E:\快点阅读\插件数据\dsh-account-keeper\accounts.json` —— **在知识库之外**，Cookie 不进网站、不进日志；UI/工具只回显 hasCookie 与末四位。HTTP 接口 `/api/account-keeper`（POST JSON；auth: required）。

## 保活怎么做的（以及不做什么）
- 用你贴的 Cookie 定期 GET 平台主页/校验地址：哔哩哔哩走 `api.bilibili.com/x/web-interface/nav`，看 `isLogin`；其它站点用启发式（HTTP 状态、是否被重定向到登录页、页面是否含"登录/扫码/passport"）→ 标 在线 / 需重新登录 / 待确认。
- **v0.3 登录窗口**：点「登录并自动绑定」后，Host 用 `chrome.exe`/`msedge.exe` 的独立 `--user-data-dir` 打开登录页，并用 `--remote-debugging-port` + CDP `Storage.getCookies` 读取该窗口的 Cookie；登录成功的标志是平台的关键 Cookie（如 B 站 `SESSDATA`、小红书 `web_session`、知乎 `z_c0`、百度 `BDUSS`），读到即保存并关闭窗口。登录仍在真实平台页面完成，插件不接触密码、不绕过验证码/风控。
- **不能**：替你在登录页上完成授权/扫码、保证平台永不掉线、绕过风控或验证码。
- AI 免费额度/签到：v0.2 起不归本插件管（用户说用其他插件即可）。

## 界面验证
- 见测试记录（cordis_inspect 的 settings.section 占用 + 实测 HTTP 路由 / 工具）。

## 路线
- v0.2：用本机已登录的浏览器（CDP/Playwright）一键导入 Cookie（不手贴）；每晚定时打开各平台"签到页"并截图留证；到期前提醒。
- v0.3：平台真实签到接口逐个适配（有官方接口的才做）；异常时发 toast/系统通知；导出状态（不含 Cookie）到知识库日报。
