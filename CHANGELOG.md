# 更新日志（Changelog）

本文档记录「想法画布」每个版本的**更新内容（What）**、**更新原因（Why）**与**具体实现（How）**，并对应仓库 Git 标签与 `dist/releases/` 本地版本备份。

> 桌面版与本地数据目录的日常内容备份由 `DiskWorkspace.swift` 写入 `~/Library/Application Support/想法画布/`；代码与分发产物的版本归档由 Git Tag 与 `dist/releases/vX.Y.Z-bN/` 共同维护。

---

## [2.2.8] (Build 26) - 2026-12-22

全面焕新「想法画布」品牌视觉标识为「交汇思格（Editorial Overlap）」设计语言，同步升级 macOS 桌面应用图标、App 顶栏与画布库矢量品牌标，并补全独立 HTML 与浏览器同步页的 Favicon。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **全新 macOS 应用图标与可复现构建脚本（[macos/CanvasIcon.icns](macos/CanvasIcon.icns)、[macos/CanvasIconSource.jpg](macos/CanvasIconSource.jpg)、[tools/build-icon.sh](tools/build-icon.sh)）**
   - **为什么**：旧版图标为扁平哑光绿底加通用三圆分支线框，缺少 macOS 光影层次与产品辨识度。
   - **做了什么**：采用暖白陶瓷底板 + 深墨哑光卡与半透明翡翠磨砂玻璃卡叠交折射四芒星光的新视觉方案；新增 `tools/build-icon.sh`，基于原生 SwiftUI `.continuous` 连续超椭圆裁切、macOS HIG 投影与高光镶边生成全套 10 档 `.iconset` 分辨率并原子打包为 `macos/CanvasIcon.icns`。
2. **顶栏与画布库矢量品牌标同步重绘，补全浏览器 Favicon（[src/index.html](src/index.html)、[src/styles/02-chrome.css](src/styles/02-chrome.css)）**
   - **为什么**：App 顶栏与画布库侧栏仍使用旧版三圆线框，离线 HTML 与浏览器同步标签页缺少自定义站点图标。
   - **做了什么**：重绘 `#i-brand` 矢量符号与 `.brand-mark` 暖白陶瓷徽章样式，通过 CSS 自定义属性透传 `<use>` 阴影树并在浅深双外观及自定义画布强调色下保持统一造型；在 `<head>` 内嵌同源内联 SVG Favicon。

---

## [2.2.7] (Build 25) - 2026-11-29

完成 19 轮全栈四路并行对抗审计（前端核心与导出、前端编辑与 Chrome 158 CDP 端到端、macOS Swift 与本地回环、MCP 与三端契约），直至第 19 轮四路独立复审全部归零（`VERIFIED_BUGS: 0`），累计根治并回归测试固化全栈 120 余项边界、安全、渲染、导出与性能缺陷。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **三端 URL / IDNA / Bidi / IPv6 安全契约对齐与链接器线性化（[src/scripts/01-rich-text.js](src/scripts/01-rich-text.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)、[macos/DiskWorkspace.swift](macos/DiskWorkspace.swift)）**
   - **为什么**：Chrome Blink、Node Ada、Bun JSC 与 macOS Swift ICU 在国际化域名（RFC 5893 Bidi、ContextJ 零宽连接符、前导组合标记、前导连字符 Punycode）、主机名 `*`/`%2A`/`＊`、百分号或 `0x` 十六进制 IPv6、带 `[...]` 的 `userinfo` 等边界存在跨引擎差异；行内中文括号链接与 Markdown 链接扫描在超长文本下存在 $O(N^2)$ 回溯卡顿（40KB 卡片渲染高达 `1,767ms`）。
   - **做了什么**：在前端与 MCP 同步内置 ICU RFC 5893 Bidi 范围表、严格 Punycode 往返校验与 IPv6 原始主机字符约束，三端统一禁止主机名中的 `*`/`%2A`/`＊` 并放行路径与 `userinfo` 中的合法字符，将 IPv6 校验限定在最后一个 `@` 之后的主机段；用线性单遍扫描重写中文括号与 Markdown 链接解析并补全全角 `）` 边界，40KB–400KB 极端长文渲染耗时降至 `25–50ms`。
2. **富文本清单统一规范化、无缩放偏差导出与高倍率缩放实时同步（[src/scripts/01-rich-text.js](src/scripts/01-rich-text.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)）**
   - **为什么**：旧版 `normalizeChecklistBlocks` 三分支逻辑在跨节点换行、块级嵌套与行内包裹块标签上不幂等；多图卡片导出存在行重叠与摘要裁切异常；`camera.scale > 1` 启用 CSS `zoom` 后导出会因缓存的缩放宽度截断 emoji 与中文胶囊标题，且缩放回退或切换画布后连线与分组框停留在旧尺寸。
   - **做了什么**：以约 110 行统一视觉行规范器重写待办块合并（净删 227 行）并排除行内包裹块标签；多图卡片 SVG/PNG 导出改用 `Range.getClientRects()` 逐行定位与 `Intl.Segmenter` 字素簇安全换行，`full` 模式取消行数截断，XML 1.0 控制字符与孤立代理对全量过滤；`CanvasExport.scene()` 导出前无条件重置 `world.style.zoom`、远景类与 `view.size` 并在 `finally` 同步恢复；新增 `syncZoomCardGeometry()` 在 `worldZoom` 变化时立即重测并重绘连线与分组框，切换画布前重置缩放状态。
3. **输入法对话框保护、检查器与交互闭环修复（[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：中文输入法组合态按 `Enter`/`NumpadEnter`/`Escape` 可能误提交或误关闭 `#text-dialog` 与 `#note-dialog`；快速关闭并重开弹窗会受异步 `close` 事件和残留 `customValidity` 影响；检查器多选混态与折叠区刷新、跨画布撤销清理及手势 `Escape` 取消存在边界遗漏。
   - **做了什么**：新增 `guardDialogIme` 与 `_resetImeGuard()` 拦截组合态及同帧确认按键并区分真实点击提交，用 `if (dialog.open) return;` 保护异步 `close` 回调并在 `openText()` 清空 `customValidity`；统一检查器唯一 `focusKey`、延迟刷新、多选混态与实时取色；完善跨画布撤销栈与删板历史清理，加固拖拽/框选/连线/平移手势的 `Escape` 与失焦取消。
4. **macOS 桌面宿主、本地回环 HTTP、MCP 协议与打包脚本加固（[macos/DiskWorkspace.swift](macos/DiskWorkspace.swift)、[macos/CanvasLoopback.swift](macos/CanvasLoopback.swift)、[macos/CanvasApp.swift](macos/CanvasApp.swift)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)、[tools/bundle.sh](tools/bundle.sh)）**
   - **为什么**：本地回环密钥初始化、导出路径符号链接/APFS Firmlink 与 255 字节文件名上限、HTTP/1.1 提前拒收与分块 LSP 头部（含 `X-Content-Length` 伪造头与无冒号后空格头部）、`.git` 符号链接/Worktree 越界与 `bundle.sh` CRLF/符号链接边界需要系统性加固。
   - **做了什么**：`DiskWorkspace` 完整接入 WHATWG + ICU UTS46 校验与文件锁保护；`CanvasLoopback` 使用 `O_NOFOLLOW`/`RENAME_EXCL` 防护密钥竞态并落实 RFC 9112 §9.6 提前拒收；`CanvasApp` 拦截指向数据目录的导出符号链接与 Firmlink 并按 APFS 255 字节上限截断文件名；MCP 统一大纲树排序、修复锚定 `^Content-Length:` 与 RFC 9110 OWS 无空格头部解析，并在 `canvas_sync_mirror` 彻底拦截符号链接/伪造 `.git` 与 Worktree `commondir` 越界；`tools/bundle.sh` 剥离 CRLF 并限制 `@include` 符号链接不得越出 `src/`。

- **验证与回归测试**
  - `bun test` 扩至 **91 条用例、23,625 次断言**（覆盖 `tools/bundle.test.mjs`、`tools/canvas-logic.test.mjs`、`tools/contract-and-fuzz.test.mjs` 与 `mcp/idea-canvas-mcp.test.mjs`），全量通过。
  - `swiftc -O -parse-as-library -warnings-as-errors` 零警告通过；`./tools/bundle.sh --check` 与 `node --check mcp/idea-canvas-mcp.mjs` 退出码 `0`；第 19 轮四路全栈对抗复审（含无头 Chrome 158 CDP 实测与真实 Swift `CanvasLoopback` 联调）全部返回 `VERIFIED_BUGS: 0`。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.7`
  - 备份归档目录：`dist/releases/v2.2.7-b25/`

---

## [2.2.6] (Build 24) - 2026-11-28

重构纯标题与空卡胶囊排版为 CSS 自适应居中布局，统一替换裸色点为语义化卡片类型下拉切换器，并修复拖拽改挂父节点与旧关系连线清理问题。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **胶囊标题居中、封面图居中与导出对齐同步（[src/styles/03-cards.css](src/styles/03-cards.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)）**
   - **为什么**：原先 `compactCardSize()` 按偏宽的固定字符像素估算胶囊宽度，且 `.card[data-profile="title"]` 保持左对齐，导致主题与纯标题胶囊右侧留出大片空白；窄封面图靠左对齐；SVG/PNG 导出未读取居中对齐属性。
   - **做了什么**：删除 JS 宽度估算 `compactCardSize()`，改为 CSS `width: max-content` 配合 `min-width`/`max-width: 254px`/`min-height` 与水平垂直居中；纯标题带状态圆点采用对称 `padding-inline: 32px` 保持视觉居中；带元信息芯片的纯标题卡自动转为 `14px` 圆角矩形避免裁切；远景 `.card-glance` 与 `.card-cover` 同步居中；`CanvasExport.textShape` 读取 `textAlign` 并在 SVG（`text-anchor="middle"`）和 PNG（`ctx.textAlign = 'center'`）同步居中绘制。
2. **统一语义化卡片类型切换器（[src/index.html](src/index.html)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：选中悬浮条、原位编辑条与右键菜单的 5 个无文字圆点容易被误认为调色盘，且深绿主题点与青绿想法点难以区分。
   - **做了什么**：新增单一类型元信息表 `toneSpecs`，悬浮条与原位编辑条改为带迷你卡片样式缩略图（实心深色胶囊 vs 彩色左竖条白卡）的紧凑下拉胶囊与带用途说明的弹层菜单，右键菜单改为 5 枚带文字胶囊，选中卡片时支持数字键 `1`–`5` 一步切换类型并跳过无变更撤销点。
3. **拖拽改挂父节点命中容差与旧关系边清理（[src/styles/03-cards.css](src/styles/03-cards.css)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：拖拽经过小胶囊时容易因像素未完全命中而无法触发改挂，且由旧 `link` 边充当树父子关系的卡片在改挂新父节点后会残留旧连线。
   - **做了什么**：为 `dropParentCandidate` 增加缩放自适应边界容差、跳过当前已有父节点并缩短悬停等待至 `120ms`；拖拽卡片降低不透明度并提升目标父卡层级；前端 `adoptAsChildren` 与 MCP `canvas_upsert_cards` 改挂父节点时同步清理充当旧树父边的 `link` 连线，同时保留跨分支普通引用连线。

- **验证与回归测试**
  - `bun test` 扩至 **38 条用例、21,775 次断言**，全部通过；浏览器实测验证 8 类卡片居中误差与 7 项类型切换交互全部通过。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.6`
  - 备份归档目录：`dist/releases/v2.2.6-b24/`

---

## [2.2.5] (Build 23) - 2026-11-27

完成全栈三路并行对抗代码审计（前端 + macOS Swift 宿主 + MCP 与三端契约），复现并一次性根治全部 20 项交互、WebKit 渲染、导出、崩溃退出与 MCP 数据契约缺陷。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **前端交互、WebKit 深色边框与导出修复（[src/styles/03-cards.css](src/styles/03-cards.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：`SVGPathElement` 不支持 `.hidden` 布尔属性导致 `#edge-preview` 连线预览线全程不可见；`WKWebView` 对 CSS 自定义变量 `--card-line` 执行 `border-color` 过渡会冻结边框色导致深色模式与导出残留亮白边框；`CanvasExport` 测宽忽略负字距会把单行英文标题截成 `…`，且含正文图片卡片在摘要模式下未按 `bodyBox` 裁切；点击小地图/侧栏或筛选隐藏不会提交 `inlineEdit`；微调/对齐/非树布局移动折叠父卡时未同步移动折叠子孙；`#views-panel` 允许 `Backspace` 误删画布卡片且大纲拖拽文本节点会抛 `TypeError`；行内纯文本粘贴在待办列表内会套入 `<div>` 并泄漏 `font-family`。
   - **做了什么**：改用 `toggleAttribute('hidden', ...)` 控制 `#edge-preview`；移除 `.card` 与 `.canvas-frame` 上针对自定义颜色变量的 `border-color`/`background-color` 过渡；`CanvasExport` 测宽计入 `letter-spacing` 并对 `hasBodyImages` 严格裁切至 `bodyBox`；小地图/样式/视图侧栏操作及卡片被隐藏时自动提交 `inlineEdit`；新增 `shiftFoldedDescendants` 统一同步折叠子孙坐标并重置过期分区框；`#views-panel` 增加聚焦与按键拦截并用 `targetEl` 保护所有 `.closest` 调用；行内粘贴对单行纯文本走 `insertText`、在列表内多行粘贴生成干净同级 `<li>`。
2. **macOS 桌面宿主退出竞态修复（[macos/CanvasApp.swift](macos/CanvasApp.swift)）**
   - **为什么**：按 `⌘Q` 等待前端落盘期间若 `WKWebView` 进程意外崩溃，`webViewWebContentProcessDidTerminate` 与 `applicationShouldTerminate` 会各自弹窗，点「返回画布」后应用会残留无网页的僵尸空窗。
   - **做了什么**：退出等待期间忽略重复崩溃弹窗，并在 `callAsyncJavaScript` 返回后检查 `self.webView == nil` 直接完成退出。
3. **MCP 排序、超链接往返、状态探测与输入契约加固（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)、[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)）**
   - **为什么**：UI 新建无 `order` 卡片被按 `0` 排到最前、非根节点 `layout.rootId` 会破坏大纲与 `order`、`canvas_get_cards` 丢弃 `richBody` 超链接导致二次编辑丢失链接、`canonicalJSON` 遇到 `undefined` 输出非法 JSON、`canvas_status` 遇老版 HTTP `404` 直接报错、跨分支 `beforeSiblingId`/`afterSiblingId` 与改挂父卡未更新顺序、摘要 `slice(0, 120)` 劈断 Emoji 代理对、`bodyToRichHtml` 残留 `\r`、畸形 `settings`/`style`/`javascript:` 来源链接缺少边界校验。
   - **做了什么**：统一 `compareNodeOrder`（`Infinity` + `(y, x, id)` 兜底），仅对真根节点前置 `layout.rootId`，新增 `extractBodyWithLinks` 还原 Markdown 链接实现无损读写往返，修复 `canonicalJSON` 跳过 `undefined` 键并映射数组项为 `null`，`canvas_status` 对 404 回落离线/锁检测，`canvas_get_outline` 改按码点截断、`bodyToRichHtml` 兼容 `\r\n`，并补全跨分支兄弟校验、改挂父卡尾序更新与 `style`/`tags`/`sources[].url` 安全边界校验。

- **验证与回归测试**
  - `bun test` 扩至 **34 条用例、21,635 次断言**，全部通过；无头 Chrome 与真实 macOS `WKWebView` 全部实测通过，零报错、零残留缺陷。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.5`
  - 备份归档目录：`dist/releases/v2.2.5-b23/`

---

## [2.2.4] (Build 22) - 2026-11-27

解决桌面端在 `> 100%` 放大浏览时因 `translate3d + scale` 位图拉伸导致的文字发虚问题，并按 947 张真实卡片 DOM 实测校准 MCP 卡片高度估算与默认间距。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **放大清晰度与平滑缩放双态渲染（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：原先 `#world` 全程使用 `transform: translate3d(x, y, 0) scale(s)`，在非 Retina 屏或任意小数倍率放大（如 `124%`、`165%`）时，WebKit 会把 `1x` 栅格化文字位图直接双线性放大并叠加亚像素平移，造成笔画发虚、发灰。
   - **做了什么**：新增 `applyWorldTransform` 双态策略，缩放动画或双指/滚轮缩放过程中继续使用 GPU `translate3d + scale` 保持高帧率流畅；停止缩放后（及初始加载、缩放结束、平移/惯性结束、手势取消或窗口失焦时），当倍率 `> 100%` 时切换为原生 CSS `zoom` 配合整像素 `translate` 让 CoreText 直接按放大后字号重绘矢量字形，`<= 100%` 保持整像素 2D `translate + scale` 避免小字号下限触发卡片换行膨胀；在 `cancelGesture()` 中同步清理 `nativeGesture` 并强制落稳清晰态，避免捏合失焦后卡在模糊模式；同步修正 `CanvasExport` 在 `zoom > 1` 下读取边框宽度的下限保护。
2. **MCP 卡片高度估算与画布间距校准（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)、[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)）**
   - **为什么**：旧版 `estimateCardHeight` 把右上角状态圆点误算为 `+34px` 底部元信息行，且未区分中英文字符宽度、行内链接 URL 与折叠已完成待办，导致估算高度虚高 50–95px；`canvas_upsert_cards` 写死 `+108 / +30 / -200` 坐标偏移，未沿用画布 `levelGap / nodeGap`；空标题带元信息卡、改挂层级 `topic` 卡与自引用 `beforeSiblingId`/`afterSiblingId` 存在边界漏判。
   - **做了什么**：按真实卡片 CSS 盒模型重写并导出 `estimateCardHeight`（含空标题带元信息卡 `data-intrinsic` 高度），947 张实测卡片平均绝对误差从 `52px` 降至 `7.1px`（中位数 `0px`、`97.1%` 落在 `±25px` 内）；`canvas_upsert_cards` 与 `canvas_create_board` 统一读取画布 `levelGap / nodeGap`、支持 `double` 模式左侧分支向左延展、改挂层级 `topic` 卡同步重算高度、拒绝自引用兄弟指针，并在内容更新时同步重算非图片卡片高度。

- **验证与回归测试**
  - `bun test` **33 条用例、21,619 次断言**全部通过；在真实 macOS `WKWebView` 与无头 Chrome 中完成缩放像素对比、窗口失焦/取消捏合回落、平移/拖拽/导出回归验证，跨模型审查确认零剩余缺陷。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.4`
  - 备份归档目录：`dist/releases/v2.2.4-b22/`

---

## [2.2.3] (Build 21) - 2026-11-27

将「分区」重构为不透明中性底色的 Figma Section 视觉（浅色 `#f0f1f4`、深色 `#151921` 配外置实色标题胶囊与折叠徽章自动留白），将默认浅色/深色主题与 MCP 新建画布切换为无点阵纯灰白/深灰黑，并通过三轮对抗代码与无头 Chrome E2E 审查清零 23 项分区交互、主题切换、导出、MCP 入口与三端契约缺陷。

### 更新与修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **Figma Section 分区视觉、折叠留白与无点阵中性默认主题（[src/styles/01-tokens.css](src/styles/01-tokens.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/02-data.js](src/scripts/02-data.js)、[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：旧版分区使用 1.5px 满饱和实线与 9% 半透明染色底纹，易与树形连线混淆且会透出底层点阵，内嵌白底标签挤压顶部卡片，右侧 `+N` 折叠胶囊穿出边框。
   - **做了什么**：将分区主体改为不透明中性底色（`--frame-bg` 浅色 `#f0f1f4`、深色 `#151921`）配 1px 极细中性边（`--frame-border` 9% 透明度），实色圆角标题胶囊外置至框体左上角上方并在 75% 缩放以下平滑补偿字号，按 WCAG 相对亮度自动切换深浅文字色；在 `CanvasViews` 集中定义 `frameMetrics`、`frameLabelInk`、`paddedBounds`（按折叠方向额外预留 34px）与 `orderedFrames`（按面积降序排层），同步用于实景渲染、小地图与 SVG/PNG 导出（新增 `stroke-opacity` 并计入外置胶囊画幅）；默认浅色/深色外观、内置主题及 MCP 新建画布默认切换为无点阵 `#f8f9fb` / `#101216`。
2. **分区层叠隔离、布局重排边界、缩放拖拽与交互状态闭环（[src/styles/05-panels.css](src/styles/05-panels.css)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：三轮对抗审查共定位并复现多项分区边界缺陷，包括 `#frames` 缺少独立层叠上下文导致多分区 `z-index` 遮挡卡片与连线、外置标题被 `#selection-tools` 吞掉双击或拉偏远离选中卡片、拖拽无关卡片导致手动分区闪烁收缩、布局/对齐/折叠展开/预览动画遗留旧 `frame.box` 拉伸、分区缩放回弹或向内拖小反而放大、选中/拖拽分区误操作隐藏折叠子卡或销毁仅含隐藏子卡的无框分区、切换视图/大纲页签未同步 `.is-selected` 以及双击缩放角标误建空白卡片。
   - **做了什么**：为 `#frames` 增加 `isolation: isolate; z-index: 0`；在 `positionSelectionBar` 中对卡片与连线选区统一避让碰撞的分区标签胶囊；`renderFrames` 增加显式 `previewLayout` 开关并由 `animatePositions` 与 `ResizeObserver` 透传；新增 `resolveFrameResize`、`visibleFrameMembers`、`resetFrameBoxesForMoved` 与 `syncFrameSelection`，统一缩放预览与落盘、过滤隐藏成员、`alignmentSnap` 跳过隐藏节点、`applyBranchPositions`/`applyLayout`/`alignSelection`/`relayoutAround` 重算过期 `frame.box`、`syncMembershipAfterDrag` 保护隐藏无框分区并同步移除随父节点拖出的折叠子孙，且 `dblclick` 忽略 `[data-frame-resize]`。
3. **深浅切换保真、SVG 表情码点安全、三端字段上限对齐与 MCP 模块导入保护（[src/scripts/02-data.js](src/scripts/02-data.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：`toggle-dark` 整块覆盖 `appearance` 会清空用户自定义的网格、主题色与卡片/连线样式；`CanvasExport` 的 `wrap()` 按 UTF-16 码元切片会将代理对 Emoji 劈断成孤立代理字符；分区名输入上限 80 字符在重载时被截断为 64 字符，来源标题在 JS 被 160 字符截断而 Swift/MCP 允许 600 UTF-8 字节；从标准输入（如 `bun -` / `node -`）导入 `mcp/idea-canvas-mcp.mjs` 时，`fs.realpathSync(process.argv[1])` 会因 `"-"` 抛出 `ENOENT`。
   - **做了什么**：`toggle-dark` 保留非极性自定义项并仅翻转明暗极性颜色；`wrap()` 改按 Unicode 码点数组切分；`CanvasData.parse` 将分区名上限提升至 80 字符并将来源标题统一为 600 UTF-8 字节限制；为 `mcp/idea-canvas-mcp.mjs` 的 `isMain` 入口判断增加异常兜底。

- **验证与回归测试**
  - `bun test` 扩至 **32 条用例、21,596 次断言**，全部通过；无头 Chrome 完成 32 项全流程 E2E、F1–F6 像素级回归与 R3-1–R3-5 边界复测，零报错、零残留缺陷。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.3`
  - 备份归档目录：`dist/releases/v2.2.3-b21/`

---

## [2.2.2] (Build 20) - 2026-11-27

补齐跨功能组合盲区审计与多轮无头 Chromium 对抗复测发现的全部 13 处边界缺陷（含跨画布历史一致性、待办富文本切换、新建空白卡片焦点状态、正文滚轮滚动与全视口响应式顶栏/抽屉防挤压），并通过 19 档视口全层级扫描确认零残留 Bug。

### 修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **跨画布撤销隔离与子画布链接防悬空（[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[tools/canvas-logic.test.mjs](tools/canvas-logic.test.mjs)）**
   - **为什么**：在画布 A 执行撤销/重做未失效画布 B 挂起的整库历史快照，切回 B 撤销会静默回滚 A 的还原结果；删除子画布后历史栈中仍残留指向已删画布的 `subBoardId` 与旧 `parentId`，单表撤销会将其复活为无法进入且无法重新提取的死链接，且会覆盖当前已重挂的层级父指针；右键菜单未校验 `subBoardId` 对应画布是否仍存在。
   - **做了什么**：`undoRedo` 同步调用 `invalidateCrossBoardUndo`、单表撤销/重做保留实时 `liveParentId` 并执行 `sanitizeBoardLinks` 清理无效或重复 `subBoardId`；`deleteBoard` 调用 `scrubDeletedBoardFromHistory` 清洗历史快照中对已删画布的引用；右键菜单按目标画布实时存在性决定展示「进入子画布」或「提取为子画布」，并新增历史清洗与链接去重单元测试。
2. **原位待办切换全面重构（[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)）**
   - **为什么**：原 `toggleChecklistCommand` 直接依赖 Chromium `execCommand('insertUnorderedList')`，存在空白正文首次点击不生效、多行或混合选区（普通文本 + 已有待办/有序列表）将列表拆散或产生删除线残影、回车生成的 `<div><ul>` 包裹层被二次套进 `<li>`、两个列表夹普通文本误走纯列表分支，以及部分选中嵌套包裹层时前后未选中片段顺序反转等边界缺陷。
   - **做了什么**：重写 `toggleChecklistCommand` 及辅助函数（`isRangeAtStartOf`、`isRangeAtEndOf`、`nodeIntersectsRange`、`selectedListItems`、`hasNonListContentInRange`、`ensureUlParent`）：空白容器直接构建标准 `<ul><li data-done="false">`；有序列表全选或部分选中均转为无序待办；混合选区与跨列表普通文本通过递归 `processNode` 拍平包裹层、提前 flush `beforeParts` 并以 `tailAnchor` 顺次追加后缀节点，保证所有嵌套与边界拖拽场景下文档顺序与 `data-done` 状态完全保真。
3. **空白新建卡片幻影选中与 `Esc` 焦点修复（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：新建空白草稿卡时点击卡片空白区域会通过 `focusin` 将尚未落盘的草稿 ID 写入 `selection.ids`，按 `Esc` 取消后残留幻影选中工具栏，再按 `Alt+ArrowRight` 触发 `TypeError`；正文框内按 `Esc` 取消新建空白卡后未将焦点交回画布。
   - **做了什么**：`focusin` 仅选中已存在于 `board().nodes` 的卡片，`render` 过滤不在当前画布或已隐藏的选中 ID；全局与 `.inline-body` 的 `Esc` 统一走 `cancelInline`，`finishInline` 在取消新建卡路径上按 `keepFocus` 将焦点交回画布。
4. **长正文原位编辑滚轮隔离（[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)）**
   - **为什么**：长文本卡片进入原位编辑后，双指/滚轮在 `.inline-body` 内滚动会被画布视口 `wheel` 监听拦截，导致无法滚动正文反而拖走整张画布。
   - **做了什么**：非 `Ctrl`/`Meta` 缩放滚轮事件命中可滚动 `.inline-body`（`scrollHeight > clientHeight + 1`）时放行给浏览器原生滚动，并补充 `overscroll-behavior: contain` 防止滚到底后穿透到画布。
5. **全视口（360px–1440px）顶栏防挤压与窄屏抽屉防重叠（[src/styles/02-chrome.css](src/styles/02-chrome.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)）**
   - **为什么**：窄窗或 1–2 级子画布下，右侧按钮栏溢出视口、右侧抽屉与右下角缩放条 `.nav` 重叠，且在 `541px` 与 `1181px` 等断点处 `#board-title` 被挤压到不足 1 个汉字宽度。
   - **做了什么**：为 `.bar-left` / `.bar-right` / `.search-trigger` / `.board-trigger` / `.breadcrumbs` 建立分层收缩优先级（`.breadcrumbs` `flex: 0 3 auto` + `.crumb-btn { min-width: 0 }`），上调品牌文字隐藏至 `1240px`、紧凑返回箭头至 `1040px`、`#file-toggle` 图标化至 `680px` 并收紧 `540px` 间距；`<= 800px` 抬高 `.nav`/`.stage-meta` 并限制抽屉最大高度，全 19 档视口（含 0/1/2 级子画布与保存状态文案展开态）下 `#board-title` 均保持 57px 以上可读宽度且零溢出、零重叠。

- **验证与回归测试**
  - `bun test` 扩至 **27 条用例、21,549 次断言**，全部通过；无头 Chromium 对 19 档视口、3 级子画布、嵌套待办切换、空白新建卡取消与滚轮滚动完成全量对抗复测，确认 0 报错、零残留 Bug。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.2`
  - 备份归档目录：`dist/releases/v2.2.2-b20/`

---

## [2.2.1] (Build 19) - 2026-11-26

集中根治 `v2.2.0` 新增功能引入的缩放可读性、分支聚焦与样式回归，并通过多轮对抗式全仓审计同步清零布局、分区、剪贴板、导出、桌面同步与 MCP 侧的全部隐藏缺陷（48 项修复，三轮复核零残留）。

### 修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **缩放概览可读性重构与屏幕空间悬浮预览泡（[src/index.html](src/index.html)、[src/styles/03-cards.css](src/styles/03-cards.css)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：`v2.2.0` 在低于 30% 缩放时隐藏第 3 层卡片文字使外围叶子全变空白框，且 `.card-glance` 放大字号可达 110px 导致文字在卡片内上下裁切、英文单词断在词中；无标题正文卡概览误显「未命名卡片」。
   - **做了什么**：移除 `is-far` 空白框隐藏与淡化，按层级与紧凑胶囊规格合理限高 `.card-glance` 字号（第 0–1 层最高 26px、第 2–3 层最高 23px、胶囊最高 21–24px），改为 `overflow-wrap: break-word` 避免词中断裂，无标题卡片取正文首行作概览；新增 100% 屏幕尺寸悬浮预览泡 `#glance-preview`（`z-index: 8`、避让所选工具栏、自动复位测宽、离屏/缩放/拖拽/弹窗/失焦即时隐藏），拉远到 23% 时全树清晰可见且悬停即读完整内容。
2. **分支钻入聚焦、筛选隐藏与分区/矩阵交互闭环（[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：分支专注下通过 `⌘K`/大纲/定位分区跳转或新建、复制、粘贴、提取子画布会让目标或新卡片立即消失；非当前分支分区和整表布局辅助线在聚焦下仍显示，甚至继续拦截卡片拖拽或触发隐形矩阵改分类；`06-views.js` 内部同名 `visibility` 函数遮蔽全局 `visibility.hidden`，导致自由模式拖挂子分支抛 `TypeError`；聚焦或筛选下调整分区大小会误踢隐藏成员卡。
   - **做了什么**：新增 `CanvasViews.ensureVisible` 在聚焦或只显匹配筛选下自动上扩或退出以显示新卡，`revealFromOutline`/`locate-frame` 跨分支跳转自动退出聚焦，`addFrame` 建空白分区自动退出聚焦，`paintLayoutGuides` 与导出在聚焦下隐藏整表辅助线，禁用聚焦态矩阵拖拽；将内部 `visibility` 改名为 `computeVisibility` 解除遮蔽，所有分区命中与拖拽归组统一传入 `visibility.hidden`，拖挂子分支同步更新分区归属；分区缩放精确保留非折叠隐藏成员与筛选保留的嵌套折叠子卡。
3. **样式对比度、左侧色条、分支虚线同步与面板交互修复（[src/styles/02-chrome.css](src/styles/02-chrome.css)、[src/styles/04-dock-and-dialogs.css](src/styles/04-dock-and-dialogs.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：浅色模式无外框或空白主题卡出现白底白字；内置冷灰蓝/羊皮纸主题剥离卡片左侧 3px 强调色条；摘要模式点击「已完成 N 项」仍被 3 行截断遮住；右键切换分支虚线后锁死样式面板读数与重置；多选不同背景卡片时属性面板漏报混合态；原位清单勾选未按缩放比换算命中区；样式面板缺少 `blur` 清理导致 `pointerup` 丢失后卡死；同步提示条层级高于 `⌘K` 搜索框，短窗口菜单被裁切。
   - **做了什么**：重构无外框/空白主题卡变量与特异性规则（覆盖浅/深色及第 3 层）；左侧 3px 色条改为仅避让 `plain`/`pill` 且 `data-custom-fill` 仅跟随单卡自定义填充；摘要模式在 `[data-show-done]` 时解除 3 行裁切并清理过期的 `data-show-done` 与焦点归还；右键切虚线与样式面板「分支」页签统一读写与清除 `edge.style` 覆盖；改为纯色计算多卡默认值并补齐 `blur` 清理；原位复选框命中区乘以 `camera.scale`；下调 `.sync-alert` 至 `z-index: 9`，补齐弹出菜单与右键菜单滚动上限、全局 `Esc` 关闭右侧抽屉与关闭抽屉重绘小地图、平移缩放关闭选择子浮层、更新操作指南标题为 `v2.2`。
4. **布局稳定性、绕行连线、子画布防环与 PNG/SVG 导出对齐（[src/scripts/02-data.js](src/scripts/02-data.js)、[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)）**
   - **为什么**：`avoidFixed` 按倒序 Map 与零浮点容差排障，在紧凑密度下会反转同级顺序并让卡片跳位；`applyLayout` 写入未动画结束的旧相机视角；矩阵切换行/列同轴时直接弹回而非互换；`⌘K` 在布局预览态跳转未退出预览；非默认 `rootId` 反向边与树形 `link` 边未走多列绕行曲线；剪切粘贴子画布入口到后代画布会形成 `parentId` 死循环且撤销不还原；导出缺失左侧 3px 色条、折叠待办按钮与 `is-far` 恢复，且 `color(srgb ...)` 在外部 SVG 编辑器变黑。
   - **做了什么**：`avoidFixed` 按轨道排序并加 `1e-6` 容差；`applyLayout` 通过 `fitNodes(..., false, anchor)` 落盘目标视角；矩阵行列下拉同轴自动互换；`goToMatch` 跳转前取消布局预览；导出 `CanvasLayout.orient` 供渲染与导出共用，`routedBranchCurve` 支持反向边与树形 `link` 边；`CanvasData.parse` 与粘贴入口阻断任意长度 `parentId` 环并按需触发整库撤销快照；`CanvasExport` 新增 `srgbToRgb` 转换、绘制 `::before` 3px 色条与 `.done-toggle` 文案。
5. **桌面同步导出修复、防 App Nap 断连与 MCP 保真修复（[macos/CanvasApp.swift](macos/CanvasApp.swift)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：`CanvasApp.swift` 全局替换 `<!-- LOCAL_CANVAS_SYNC -->` 同时改坏了页面脚本中的导出模板，导致浏览器同步页导出的离线 HTML 无法在 HTTP 下打开；桌面版后台闲置后触发 macOS App Nap 使 `127.0.0.1:47471` 本地接口超时；浏览器同步重载后草稿基线丢失或误报冲突、已开页签粘贴 `#pair=` 链接被吞；MCP 更新正文时正则遇 `alt` 含 `>` 会截断并销毁嵌入图片，且 `canvas_get_cards(branchRootId)` 漏掉 `link` 子节点。
   - **做了什么**：Swift 端仅替换首处占位符且前端拆分字面量双保险；回环服务就绪期间持有 `.userInitiatedAllowingIdleSystemSleep` 活动并在不可用/退出时释放；草稿持久化 `base` 基线并在服务端已同步同内容时自动清理，`hashchange` 始终执行 `/pair` 重配并恢复冲突提示按钮；MCP 改用引号感知正则保留完整 `<img>` 标签并统一用 `buildOutlineTree` 展开分支卡片。

- **验证与回归测试**
  - `bun test` 扩至 **26 条用例、21,542 次断言**，全部通过；完成 54 卡 4 级树 23%/34%/100% 实时浏览器视觉验收与三轮对抗式代码及无头 Chromium 复核，确认零残留 Bug。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.1`
  - 备份归档目录：`dist/releases/v2.2.1-b19/`

---

## [2.2.0] (Build 18) - 2026-11-26

围绕数百张卡片规模的大画布阅读体验，完成六项视图与布局优化，并在全量自动化测试与真实画布浏览器对比中验证通过。

### 更新清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **树形叶子多列网格与绕行连线（[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[tools/canvas-logic.test.mjs](tools/canvas-logic.test.mjs)）**
   - **为什么**：水平树形布局下，一个节点下挂 5 到 16 张叶子卡片时会排成一根很长的竖条，纵向翻找成本高。
   - **做了什么**：在 `CanvasLayout.layers` 新增 `leafGrid` 与 `gridMetrics`，向右与双侧树形模式下将 5 至 9 张纯叶子子节点排为 2 列、10 张及以上排为 3 列，且不挤占更深子树的全局层级列宽；新增 `routedBranchCurve` 与 `branchEdgeCurve` 供渲染与 SVG/PNG 导出共用，让第 2、3 列连线绕行卡片行缝和列缝而不穿过同级卡片。
2. **按层级区分卡片视觉、去除冗余类型行与右上角状态圆点（[src/styles/03-cards.css](src/styles/03-cards.css)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/09-export.js](src/scripts/09-export.js)）**
   - **为什么**：旧版全树主题卡共用重色底，顶部重复出现「主题」「素材」字样，底部反复挂出状态标签，整屏视觉重量接近。
   - **做了什么**：卡片写入 `data-depth`，第 0 至第 2 层主题卡保持深色实底，第 3 层及更深卡片切换为浅底加左侧 3px 强调色条；移除顶部 `.card-type` 行；状态标签改为右上角彩色圆点，采用右对齐反向布局使悬停或选中时向左展开完整名称且圆点位置固定，同步对齐导出坐标。
3. **按缩放切换标题速览（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/styles/03-cards.css](src/styles/03-cards.css)）**
   - **为什么**：拉远看全图时正文和标题过小，看不清大结构。
   - **做了什么**：缩放低于 60% 进入 `is-overview` 后隐藏正文并在卡片内居中放大显示加粗标题；低于 30% 进入 `is-far` 后淡化并隐藏第 3 层及以下卡片的文字，突出上层主干。
4. **单分支钻入视图与可点击路径（[src/scripts/06-views.js](src/scripts/06-views.js)、[src/index.html](src/index.html)、[src/styles/05-panels.css](src/styles/05-panels.css)）**
   - **为什么**：旧版聚焦分支仅淡化其余卡片，大画布上干扰仍强，且无法沿层级逐级返回。
   - **做了什么**：`CanvasViews.focus` 改为隐藏分支外卡片并在目标折叠时自动展开；顶部路径条渲染最多 4 级可点击祖先面包屑和「看全部 Esc」按钮；切换焦点或退出前自动收口原位编辑。
5. **避让浮动工具栏与浮岛自动让位（[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/styles/04-dock-and-dialogs.css](src/styles/04-dock-and-dialogs.css)）**
   - **为什么**：定位、聚焦或弹出卡片悬浮操作条时容易压住顶栏、底栏或路径条。
   - **做了什么**：`chromeTopLimit` 统一计入可见的路径条和筛选条底边，新增 `canvasSafeInsets` 供 `reveal` 与 `fitNodes` 使用；`paintChromeCover` 检测卡片位于浮岛下方时自动降低浮岛透明度，悬停或聚焦恢复不透明。
6. **已完成待办默认收起（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/09-export.js](src/scripts/09-export.js)）**
   - **为什么**：深色卡片上带删除线的已完成待办对比度偏低且拉长卡片高度。
   - **做了什么**：非编辑状态下默认隐藏已完成待办条目并去除删除线，在 `.card-copy` 中增加独立 `.done-toggle` 按钮按需展开或收起，标题模式与导出自动跳过隐藏条目。

- **验证与回归测试**
  - `bun test` 扩至 **23 条用例、18,251 次断言**，全部通过；并在真实 907 卡画布浏览器环境下完成新旧对比与边界回归。
- **版本标记与备份**
  - Git 提交及标签：`v2.2.0`
  - 备份归档目录：`dist/releases/v2.2.0-b18/`

---

## [2.1.4] (Build 17) - 2026-11-26

一次性根治前后端深度审计发现的全部 17 项缺陷，并引入「JS / Swift / MCP 三端统一数据契约测试」「真实 Swift 回环服务协议测试」与「200 步随机状态压测」作为长期结构性防回归护栏。

### 修复与加固清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **跨画布撤销安全与 Unicode 码点安全截断（[src/scripts/01-rich-text.js](src/scripts/01-rich-text.js)、[src/scripts/02-data.js](src/scripts/02-data.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)）**
   - **为什么**：在画布 A 执行「提取为子画布」写入整库快照后，再到其他画布编辑或新建/导入画布，切回按 `⌘Z` 会静默覆盖整个 `workspace.boards`；按 UTF-16 码元 `.slice()` 截断长标题或图片 `alt` 会拆分 Emoji 留下孤立代理码点，导致 Swift `JSONDecoder` 拒收保存或下次无法启动。
   - **做了什么**：新增 `invalidateCrossBoardUndo`，在跨画布编辑、新建、删除、导入及同步合并时自动清理过期的整库快照与他表主题快照；新增 `sanitizeUnicode` 与按 Unicode 码点切分的 `sliceChars`，统一收口剪贴板粘贴、图片 `alt` 及 `CanvasData.parse` 解析，彻底杜绝孤立代理码点。
2. **统一快捷键与焦点路由、原生退出与弹窗 Sheet 防护（[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[macos/CanvasApp.swift](macos/CanvasApp.swift)）**
   - **为什么**：焦点留在浮条按钮或属性面板时 `Delete`/`E`/`Tab`/`⌘S`/`⌘Z` 失效；`⌘K` 未关闭右键与子浮层；桌面版 `applicationShouldTerminate` 返回 `.terminateCancel` 会中断 macOS 重启/关机及 AppleScript 退出；布局预览与非输入弹窗中按 `⌘A` 会全选顶部栏文字污染后续复制，按 `⌘Z` 会误撤销历史；原生保存面板打开时菜单栏仍可在背后叠弹 sheet。
   - **做了什么**：统一 `isTextInputEl` 与 `hasSelectedText` 状态判定，把修饰键命令提前至按钮过滤前执行并放行属性面板内 `⌘Z`/`⌘Y`/`⌘S`，快捷色点/固定按钮/浮层 `Esc` 后自动归还画布焦点，浏览器 `⌘C`/`⌘X` 不再窃取文本选区、`⌘A` 兼容聚焦卡片、`paste` 使用可选链防 Safari `Text` 节点报错；`CanvasApp.swift` 改用标准 `.terminateLater` + `sender.reply(toApplicationShouldTerminate:)` 并为所有原生 Sheet 命令加防叠加保护。
3. **正文链接保真、待办清单编辑、主题删除按钮与布局/分区/模式细节修复（[src/scripts/04-layout.js](src/scripts/04-layout.js)、[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/styles/05-panels.css](src/styles/05-panels.css)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - 新增 `linkifyRichElement` 在渲染 `richBody` 时保留并自动识别文本中的 URL 链接；修复待办编辑中 `Shift+Enter` 删前一行、加粗开头重复前缀、普通空段落被吸回待办、空图待办按回车删图以及中间行回车分割问题。
   - 为自定义主题容器补加 `.inspector-theme-wrap` 修复悬停删除按钮 `×` 透明不可见；矩阵/时间轴/鱼骨图统一过滤折叠隐藏节点且局部范围布局不再污染整表辅助线；连线/平移模式下屏蔽复选框、链接与图片灯箱误触并重置触控惯性速度；修复分区拖拽缩回与窄卡空分区下限（`120×90`）、剪切粘贴子画布入口 `parentId`/失效引用同步、大纲 `↑`/`↓` 树形重排、树形折叠避让内部固定卡，以及图片粘贴文件名 DOM 转义。
4. **Swift 回环服务协议边界、MCP 契约对齐与打包脚本加固（[macos/DiskWorkspace.swift](macos/DiskWorkspace.swift)、[macos/CanvasLoopback.swift](macos/CanvasLoopback.swift)、[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)、[tools/bundle.sh](tools/bundle.sh)、[build.sh](build.sh)）**
   - `DiskWorkspace.swift` 拆分 `CanvasValidationError` 使 `PUT /api/state` 校验与版本降级错误准确返回 `400 invalid_snapshot`；`CanvasLoopback.swift` 放行跨端口 UTF-8 Cookie 且关闭 MCP 接入时对 Bearer 写入返回 `401 unauthorized`。
   - MCP `validateWorkspace` 补全孤立代理字符与 5 个强类型卡片字段校验；`offlineRead`/`offlineWrite` 补齐缺失主文件备份防覆盖保护，并将读旧文件与历史备份写入全量收进 `flock` + `dir_fd` + `O_NOFOLLOW` + `fsync` 原子区；`saveWorkspace` 实时重检 `local-api.disabled`；修复无 `order` 卡片 `beforeSiblingId`/`afterSiblingId` 排序、128 字符长 ID 连线越界、`resolveBoard` 精确名称优先、`httpCall` 线性缓冲与 RST 截断防护，以及 `startStdioServer` 通用头识别和 `EOF` 收尾。
   - `tools/bundle.sh` 改用同目录临时文件原子替换、信号清理与段末换行保护；`build.sh` 从同一构建快照复制独立 HTML 归档。
5. **三端统一契约测试、真实 Swift 回环测试与 200 步随机压测（[tools/contract-and-fuzz.test.mjs](tools/contract-and-fuzz.test.mjs)、[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)）**
   - 新增自动编译运行真实 Swift `DiskWorkspace` 与 `CanvasLoopback` 的跨端契约与压测套件，`bun test` 扩至 **20 条用例、5,819 次断言**，全部通过。

- **版本标记与备份**
  - Git 提交及标签：`v2.1.4`
  - 备份归档目录：`dist/releases/v2.1.4-b17/`

---

## [2.1.3] (Build 16) - 2026-11-26

集中修复桌面版与离线 HTML 剪贴板及编辑菜单路由、矩阵/时间轴/鱼骨图辅助线导出、MCP 无长度头 HTTP/1.1 响应分包解析，以及原位空卡切换类型后展开大窗丢类型等 4 处缺陷。

### 修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **桌面版、离线 HTML 剪贴板写入与 macOS「编辑」菜单路由修复（[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[macos/CanvasApp.swift](macos/CanvasApp.swift)）**
   - **为什么**：桌面版 `WKWebView` 与双击打开的离线 HTML 均运行在非安全 `file://` 源，直接调用 `navigator.clipboard.writeText` 会报错或静默失败，导致「复制为 Markdown」「复制来源地址」不可用，且 `⌘C` 未同步系统剪贴板使后续 `⌘V` 误粘贴旧文本；同时 macOS 菜单栏的剪切/复制/全选直接绑定 `NSText`，页面未监听 `copy`/`cut` 事件导致桌面端操作画布卡片不生效。
   - **做了什么**：在 `CanvasApp.swift` 新增 `clipboard-write` 消息通道写入 `NSPasteboard.general`，并将菜单栏「剪切 / 复制 / 全选」接入 `window.ideaCanvasCommand`（在输入框、弹窗、文本选区及原生保存/打开面板 sheet 中自动回退原生 `NSText`）；前端新增统一 `writeClipboardText`（按事件 `clipboardData` → 桌面端 IPC → 安全上下文 `navigator.clipboard` → `file://` 同步离屏 `textarea` `execCommand('copy')` 降级并恢复焦点），并补齐画布 `copy`/`cut` 事件监听。
2. **分类矩阵、时间轴与鱼骨图导出补齐布局辅助结构（[src/scripts/09-export.js](src/scripts/09-export.js)）**
   - **为什么**：`CanvasExport.scene` 此前仅导出分区、连线与卡片，未绘制 `displayedLayout().guides`，导致三种结构化布局导出的 PNG / SVG 丢失网格线、行列标题、时间轴序号与鱼骨主轴。
   - **做了什么**：整图导出时一并绘制矩阵交替行底纹、辅助线、带底色描边的行列标题、时间轴主轴与编号、鱼骨脊柱与分支骨，将其边界纳入导出画幅计算防裁切，并在矩阵导出中保持与画布一致的淡化连线与连线标签；单卡/局部子树导出保持紧凑裁切不混入整表网格。
3. **MCP 底层 HTTP/1.1 无 `Content-Length` 非分块响应完整性修复（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：`parseHttpResponse` 在 `data` 事件到达首个 TCP 包时，对既无 `Content-Length` 又非 `chunked` 的响应会直接结算导致多包响应被截断。
   - **做了什么**：为 `parseHttpResponse` 增加 `eof` 参数，非 `204`/`304` 且无长度头与分块编码的响应等待连接 `end` 后再解析。
4. **原位新建空卡切换类型后展开大窗或粘贴图片保留卡片类型（[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)）**
   - **为什么**：新建空卡未输入文字前点击原位工具栏切换类型，再点「大窗」或直接粘贴图片时，`syncInline` 因空新卡提前返回导致已选 `tone` 未写回节点，打开大窗后回退为默认「想法」。
   - **做了什么**：在展开大窗与粘贴图片收口前同步写入 `targetNode.tone = inlineEdit.tone`，并在 `finishInline`/`cancelInline` 主动清理 `triggerKey` 抑制监听。
5. **回归测试扩容（[tools/canvas-logic.test.mjs](tools/canvas-logic.test.mjs)、[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)）**
   - 新增剪贴板多环境降级路由、矩阵/时间轴/鱼骨图 SVG 引导层导出，以及 MCP 无长度头分包 HTTP 响应测试（共 16 条测试、185 次断言全部通过）。

- **版本标记与备份**
  - Git 提交及标签：`v2.1.3`
  - 备份归档目录：`dist/releases/v2.1.3-b16/`

---

## [2.1.2] (Build 15) - 2026-11-26

围绕多轮代码审计与浏览器端到端压测，集中修复原位编辑生命周期、快捷键防串键、折叠子树与分区联动、多图导出、macOS 隐藏窗口弹窗与路径校验，以及 MCP 本地回环和协议边界问题。

### 修复清单（更新了什么 / 为什么更新 / 具体做了什么）

1. **原位编辑完整卡片 DOM、未提交清理与确定性快捷键防串键（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：原位新建卡片此前挂载精简 DOM，缺失连线桩、宽调抓手、折叠按钮与 `ResizeObserver` 监听；在空新卡上按 `Shift+Enter` 后按 `Tab` 会产生悬挂连线；`rAF` 延时聚焦会与 Chromium `char` 事件竞态导致 `N`/`E` 首字符偶发写入输入框；`e.stopPropagation()` 阻断编辑与面板内 `⌘K`。
   - **做了什么**：抽出完整卡片构建函数 `createCardView` 供新建与渲染共用；在 `finishInline`、`cancelInline` 解除 `ResizeObserver` 观察并移除未提交临时 DOM；校验 `Tab` 创建子卡前父节点已真实写入画布；为 `N`/`E` 触发的 `openInline` 与 `openText` 增加 `triggerKey` 的 `beforeinput`/`input` 一次性抑制并保持同步聚焦；允许 `⌘K`/`Ctrl+K` 从原位编辑、[属性面板](src/scripts/05-inspector.js) 与分区改名框冒泡；在 `runAction` 与 `openNote` 执行前自动收口 `inlineEdit`；修复点击底部「来源 · 备注」胶囊无法二次关闭浮层的问题。
2. **折叠分支建子卡、拖拽改挂、分区移动与多图导出修复（[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - **为什么**：向已折叠父卡新增子卡会立即被隐藏；把折叠节点拖拽改挂或整组拖动时会把已折叠后代留在旧坐标；无 `box` 分区先改坐标后计算边界导致无法拖出分区；多图无文卡片会隐藏第 2 张起图片；正文插图导出时文字与图片重叠；提取折叠子树为子画布后残留父卡折叠标记。
   - **做了什么**：新建子卡写入时自动展开父卡；`extractToSubBoard` 改用 `!movedSet.has(id)` 清理折叠记录，保留下级 `subBoardId` 并重绑孙子画布 `parentId` 与 `layout.rootId`；拖拽与 `adoptAsChildren` 同步平移未固定隐藏子孙；拖拽前预先记录 `preDragBoxes` 并过滤隐藏成员；`renderCards` 在插入富文本后判断正文显隐；`CanvasExport.cardShapes` 遇到正文内插图时按元素区块分别定位文字与图片，`scene` 传 `visibility.hidden` 计算分区范围，`exportScopeIds`/`exportBoard` 过滤隐藏节点。
3. **来源备注 UTF-8 上限对齐、中文路径、撤销清理与冲突副本保护（[src/scripts/01-rich-text.js](src/scripts/01-rich-text.js)、[src/scripts/02-data.js](src/scripts/02-data.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)）**
   - 新增按码点不截断的 `utf8Slice` 与支持非 ASCII 相对路径的 `cleanSourceUrl`，统一 `note`（16KB UTF-8）与 `sources`（64 条、600B 标题、4096B 路径）前后端上限；允许 `richBody: null` 兼容桌面端解码；`parseMarkdownTree` 支持围栏代码块保护与 `[✓]` 待办；`deleteBoard` 清理其他画布撤销栈中的整库快照防止已删画布被还原；`saveConflictCopy` 空基线不再抛出 `JSON.parse('')` 异常；`pullShared` 跳过分区原位重命名期，对齐指令坐标做画布范围钳位（[src/scripts/04-layout.js](src/scripts/04-layout.js)）。
4. **macOS 桌面端窗口弹窗与导出目录防护（[macos/CanvasApp.swift](macos/CanvasApp.swift)）**
   - **为什么**：窗口经 `Cmd+W` 隐藏后若存在未保存草稿直接退出或点击同步链接菜单，表单式提示卡附着在不可见窗口上导致无法操作与退出卡死；APFS 默认大小写不敏感使 `画布数据.JSON` 绕过原有覆盖保护。
   - **做了什么**：在 `applicationShouldTerminate`、`copySyncLink` 与 `toggleLocalAPI` 弹出 sheet 前唤起窗口前置；导出目标检查改用不区分大小写路径校验并屏蔽整个 `store.root` 本地数据目录。
5. **MCP 回环传输、LSP 分帧、离线写入与参数校验加固（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - `httpCall` 改用 `node:net` 直连 `127.0.0.1` 彻底绕开系统 `HTTP_PROXY`，支持 `ECONNRESET` 前已到达 HTTP 4xx 响应解析（如 413 体积超限）、`Content-Length` 与 chunked 完整性校验；`startStdioServer` 支持分块首包与 `Content-Type` 先行的 LSP 头并用 `.catch()` 防异步链挂死；`offlineRead`/`offlineWrite` 增加 `O_NOFOLLOW`、`fstat`、全量写入循环与 `.tmp` 异常清理；拒绝 `NaN`/`Infinity` 数值、不支持的 `board.view` 缺省与不存在的同级参考节点，`canvas_status` 无密钥锁定时正确回报状态，`canvas_get_cards` 支持 `limit <= 0`，`canvas_upsert_cards` 支持 `parentId: null` 与 `priority: 'none'`，`canvas_sync_mirror` 校验文件存在/JSON 合法并保留镜像 `themes`。
6. **构建脚本输出权限与回归测试扩容（[tools/bundle.sh](tools/bundle.sh)、[build.sh](build.sh)、[tools/canvas-logic.test.mjs](tools/canvas-logic.test.mjs)、[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)）**
   - 修正 `mktemp` `0600` 产物权限未重设为 `0644` 的问题（兼容 macOS BSD `chmod` 语法）；测试覆盖增至 13 条用例、153 次断言，全部通过。

- **版本标记与备份**
  - Git 提交及标签：`v2.1.2`
  - 备份归档目录：`dist/releases/v2.1.2-b15/`

---

## [2.1.1] (Build 14) - 2026-11-26

集中修复前端画布、剪贴板、大纲树、导出渲染与 MCP 服务的 13 处边界缺陷，并补充核心逻辑回归测试。

### 修复清单（更新了什么 / 为什么 / 做了什么）

1. **MCP 保真富文本与插图（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：此前 AI 通过 `canvas_upsert_cards` 更新正文时会直接清空不含内联链接的 `richBody`，导致用户粘贴的截图和格式丢失。
   - **做了什么**：正文文本未变化时原样保留 `richBody`；正文变更且原有 `<img>` 时提取保留所有图片再拼接新段落 HTML。
2. **MCP 离线写入对齐桌面端字节上限（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - **为什么**：桌面端关闭期间离线写入超长 `note` 或过量 `sources` 会导致下次启动被 `DiskWorkspace.swift` 拒载整库。
   - **做了什么**：在 `validateWorkspace` 强制校验 `note <= 16KB`、`sources <= 64`、标题与 URL UTF-8 字节上限。
3. **MCP 删卡清理、同批排序、星标与镜像口径统一（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）**
   - `canvas_delete_cards` 同步清理 `settings.folded`、`frames[].members` 及失效 `layout.rootId`。
   - `canvas_upsert_cards` 放弃 `Number.MAX_SAFE_INTEGER` 占位（修复 `-0.5` 浮点精度失效），改为按每张卡增量重算顺序。
   - `VALID_PRIORITIES` 与 Schema 补全 `star`；新建画布默认配置对齐 v2.1 配色；`canvas_get_outline` 采用 `buildOutlineTree`（两阶段 `branch`/`link` 无环树）与前端大纲保持一致。
4. **单卡带子节点复制粘贴保真与「复制卡片」深拷贝（[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)）**
   - **为什么**：单选父卡按 `⌘C` 时内部仅复制单卡而剪贴板写入整棵子树 Markdown，粘贴因文本比对不匹配退回纯文本解析；「复制卡片」浅拷贝共享对象数组与 `subBoardId`。
   - **做了什么**：粘贴比对直接核对内部载荷生成的 `clipboardText`，粘贴跨画布重复 `subBoardId` 时清理重复入口；`duplicateSelected` 改用 `structuredClone` 并清除 `subBoardId`。
5. **导入 JSON 与冲突副本重建父子画布引用（[src/scripts/10-clipboard.js](src/scripts/10-clipboard.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)）**
   - `importFile` 与 `saveConflictCopy` 统一先生成旧→新画布 ID 映射表，再同步更新 `settings.parentId` 与卡片 `subBoardId`。
6. **退出应用 / 切走标签前刷新原位编辑（[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)）**
   - 在 `ideaCanvasBeforeQuit`、`pagehide`、`visibilitychange`、`beforeunload` 均优先执行 `syncInline()` 提交未落盘文字。
7. **原位编辑隐藏重复封面图与延后聚焦防串键（[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)）**
   - 原位编辑隐藏只读 `.card-cover` 改为单份 `.inline-body img` 显示；初始聚焦延后至下一 `requestAnimationFrame`，消除 `E` / `N` 键进入编辑偶发写入字母的问题；空白处右键「展开全部折叠分支」改为直接调用 `CanvasViews.expandAll()`；`Enter` 同步支持编辑选中连线；大纲 `setParentEdge` 与 `addBranch` 兼容仅有普通关系线的节点。
8. **导出细节与小地图边界修正（[src/scripts/09-export.js](src/scripts/09-export.js)、[src/scripts/06-views.js](src/scripts/06-views.js)、[src/scripts/07-render.js](src/scripts/07-render.js)）**
   - PNG/SVG 导出时临时移除概览/缩略字体放大类、为待办清单项补全 `☑`/`☐` 符号、为类型胶囊绘制色点；小地图计算分区框时过滤隐藏节点。
9. **自动化测试扩容（[mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs)、[tools/canvas-logic.test.mjs](tools/canvas-logic.test.mjs)）**
   - 新增 MCP 富文本保真/字节上限/同批排序/删卡清理测试，以及前端 `CanvasData` 与 `CanvasLayout` 核心逻辑单元测试。

- **版本标记与备份**
  - Git 提交及标签：`v2.1.1`
  - 备份归档目录：`dist/releases/v2.1.1-b14/`

---

## [2.1.0] (Build 13) - 2026-11-26

本次版本涵盖四个阶段的连续迭代：卡片来源与 MCP 增强、渲染与沉浸窗口重构（Wave 1）、高频交互与工程化拆分（Wave 2），以及全站深浅色闭环与视觉精修（Wave 3）。

### 1. 卡片来源与补充说明（Provenance）及 MCP 增强

- **更新了什么**
  - 为每张卡片新增可选 `note`（补充说明 / 边界备注）与 `sources`（来源链接列表），并在卡片底部胶囊栏提供一键浮层查看（`#card-source-popover`）。
  - MCP 服务新增对 `note` / `sources` 的读写校验、内联链接自动转富文本及估算卡高适配。
- **为什么更新**
  - 调研类或资料整理类画布需要追溯观点出处与适用边界，直接把长链接和采样备注塞进正文会导致画布卡片臃肿。
- **具体做了什么**
  - [macos/DiskWorkspace.swift](macos/DiskWorkspace.swift) 与 [src/scripts/02-data.js](src/scripts/02-data.js) 扩展 `Card` 结构，对 `note` 长度（2000 / 16KB 字节上限）和 `sources` 数量、标题、URL 协议做边界校验。
  - [src/scripts/07-render.js](src/scripts/07-render.js) 与 [src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js) 在卡片底部渲染「来源 · 备注」按钮、定位浮层与编辑弹窗折叠区 `#note-provenance`。
  - [mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs) 与 [mcp/idea-canvas-mcp.test.mjs](mcp/idea-canvas-mcp.test.mjs) 补齐 `renderInlineLinksHtml`、`makeRichBody`、`estimateCardHeight` 和 `sources`/`note` schema 验证与单测。

### 2. Wave 1：渲染性能、macOS 全沉浸窗口与卡片视觉重塑

- **更新了什么**
  - macOS 桌面端升级为隐藏原生标题栏的全画布无界窗口，自适应深浅外观与背景色。
  - 卡片定位、连线重绘、相机缩放平移、语义缩略视图、浮动工具条与检视器控件全面重构。
- **为什么更新**
  - 旧版依赖 `left`/`top` 布局、全量重建 SVG 连线、缩放时靠 `display: none` 折叠卡片高度引起重排卡顿，同时顶部占位栏与 3px 左侧彩条导致界面观感偏重、不够通透。
- **具体做了什么**
  - **macOS 原生窗口（[macos/CanvasApp.swift](macos/CanvasApp.swift)）**：启用 `.fullSizeContentView`、`titleVisibility = .hidden`、`titlebarAppearsTransparent = true`，通过 `window-chrome` JS 桥接同步 `NSAppearance`（`.aqua` / `.darkAqua`）与窗口/WebView 底色，监听全屏切换设置 `--chrome-top: 30px`。
  - **渲染管线（[src/scripts/07-render.js](src/scripts/07-render.js)）**：卡片和分区改用 `transform: translate(...)` 定位；引入 `ResizeObserver` 缓存 `cardRect`；SVG 连线改为 `edgeIndex` 增量复用并在拖拽期间只更新关联边；补充 `animateCamera` 与平移惯性滑行；布局、折叠、对齐、撤销切换改为逐帧同步的 `animatePositions`。
  - **编辑与语义缩放（[src/styles/06-editing-and-menus.css](src/styles/06-editing-and-menus.css)）**：原位编辑保留类型徽标、封面与元信息胶囊，并把按键提示条移出卡外；缩放低于 `48%` 时仅通过 `opacity` 淡出正文，消除卡片跳动。
  - **视觉降噪（[src/styles/01-tokens.css](src/styles/01-tokens.css)、[src/styles/02-chrome.css](src/styles/02-chrome.css)、[src/styles/03-cards.css](src/styles/03-cards.css)、[src/styles/04-dock-and-dialogs.css](src/styles/04-dock-and-dialogs.css)）**：补全缺失的 `--surface`、加入高光内描边 `--glass-highlight`；去除重色卡片底色与 3px 左彩条，统一纯净底色配顶部 5% 微洗渐变与圆角徽标；选中态改用柔光外环；静默状态指示条 `#storage-status` 在 1.8 秒后自动收窄为圆点；移除左下角版本浮窗，选区栏 `.selection-tools` 精简为自定义 `#align-popover` 与 `#selection-more-popover`。
  - **连线与控件（[src/scripts/05-inspector.js](src/scripts/05-inspector.js)）**：四边新增 `.card-port` 圆形连线桩（避让 `.card-fold` 自动偏置到 26%）；折线改用圆角二次贝塞尔 `Q` 拐角、空心折角箭头与圆角标签胶囊；主题同步圆角小地图；属性面板接入预设色板与分段控制器。

### 3. Wave 2：高频交互补齐、多格式导出、桌面端原生集成与源码模块化

- **更新了什么**
  - 新增拖动磁吸对齐、方向键空间导航、拖放改挂父分支、`⌘K` 命令面板、非破坏性远端同步合并、PNG/SVG/Markdown 导出、macOS 原生菜单与窗口记忆。
  - 把约万行的单文件 HTML 拆分为 `src/` 模块目录与 `tools/bundle.sh` 构建脚本，并修复若干旧布局边界缺陷。
- **为什么更新**
  - 原先的参考线仅做绘制没有真吸附、键盘无法直接选卡、AI/同步写回会重置视野和撤销栈、导出缺乏图片和 Markdown 载体、单文件难以维护与定位问题。
- **具体做了什么**
  - **交互效率（[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/scripts/06-views.js](src/scripts/06-views.js)）**：实现 `7 / camera.scale` 阈值 `alignmentSnap`（按住 `Option` 禁用）；方向键按空间方位跳转选卡、`Shift+方向键` 加选、`⌥+方向键` 像素微调；拖动卡片悬停目标卡片 `350ms` 显示 `.is-drop-parent` 并通过 `CanvasViews.adoptAsChildren` 改挂分支与局部重排。
  - **命令面板与同步体验（[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/scripts/03-workspace-sync.js](src/scripts/03-workspace-sync.js)）**：`#search-panel` 合并 `paletteCommands`（支持 `>` 仅命令与跨动作 `runAction` 预览退出保护）；`adoptShared` 合并远端变更时保留当前选区、镜头视野、筛选及未变动画布的撤销历史，并为更新卡片触发 `1.8s` `.is-remote-updated` 高亮闪烁；`inlineEdit` 期间暂停 `pullShared`。
  - **多格式导出与桌面集成（[src/scripts/09-export.js](src/scripts/09-export.js)、[macos/CanvasApp.swift](macos/CanvasApp.swift)）**：新增 `CanvasExport`（`scene`、`toSVG`、最高 2x 分辨率 `toPNG`）与 `exportBoard`，支持按整图或单分支导出 PNG / SVG / Markdown，扩展 macOS `NSSavePanel` 支持 `png` base64；新增 `IdeaCanvasMainWindow` 窗口位置记忆与「文件 / 编辑 / 显示 / 窗口」原生菜单（WebKit 文本框 `⌘Z`/`⇧⌘Z` 通过 `'native'` 返回值委托给 `NSApp.sendAction`）。
  - **工程拆分与缺陷修复（[tools/bundle.sh](tools/bundle.sh)、[tools/bundle.test.mjs](tools/bundle.test.mjs)、[src/scripts/04-layout.js](src/scripts/04-layout.js)）**：拆分为 18 个 `src/` 文件并接入 `build.sh` 与 `bun test` 校验；补导出 `CanvasLayout.project` 与 `avoidFixed`，修复单卡复制 Markdown、树形折叠避障与自由布局改挂重叠问题。

### 4. Wave 3：整体 UI 精修、深色模式闭环与控件质感升级

- **更新了什么**
  - 修复冷灰蓝等主题切换时的主题色割裂和深色模式穿帮；降低画布常驻控件视觉噪点；新增分支层级线宽与「一键多彩分支」；升级主题可视化缩略卡、筛选顶部提示条、`⌘K` 高亮遮罩、编辑/帮助弹窗排版及增强型小地图。
- **为什么更新**
  - 第二轮完成后，画布仍存在若干细碎穿帮：深色下系统控件与提示条对比度异常、冷灰蓝主题中心卡和品牌标依然发绿、已展开 `−` 按钮常驻压线、分支线缺少主次层级、主题下拉框无法所见即所得、弹窗表单感偏重。
- **具体做了什么**
  - **主色贯通与深色闭环（[src/scripts/07-render.js](src/scripts/07-render.js)、[src/styles/01-tokens.css](src/styles/01-tokens.css)、[src/styles/03-cards.css](src/styles/03-cards.css)、[src/styles/04-dock-and-dialogs.css](src/styles/04-dock-and-dialogs.css)）**：`paintAppearance` 联动 `<meta name="color-scheme">`、太阳/月亮图标切换，并用 `mixHex` 派生主题卡深色渐变（同时保持 `cardDefaultsFor` 不覆盖 `topic` 卡底色以保留主题渐变）；`.toast`、`#sync-alert`、代码块、色板边框补全深色适配；移除顶栏「布局」按钮伪激活态；收紧 740px 搜索折叠断点；统一抽屉关闭钮为 SVG 图标。
  - **画布克制感与分支表达（[src/styles/05-panels.css](src/styles/05-panels.css)、[src/scripts/07-render.js](src/scripts/07-render.js)、[src/scripts/11-input-and-startup.js](src/scripts/11-input-and-startup.js)、[src/scripts/06-views.js](src/scripts/06-views.js)）**：已展开 `−` 折叠钮默认隐藏、悬停或选中显现，已折叠 `+N` 常驻以强调色高亮；分支线条按树深逐级减细并默认隐藏箭头；右侧 `.card-size` 改为细长竖条抓手；悬停聚焦加 160ms 防抖并柔化淡出比例；关闭视图抽屉后画布顶部保留 `#view-filter-strip` 筛选条。
  - **控件、命令面板、弹窗与小地图（[src/scripts/05-inspector.js](src/scripts/05-inspector.js)、[src/scripts/08-editing-and-search.js](src/scripts/08-editing-and-search.js)、[src/index.html](src/index.html)）**：主题列表改用 2 列实时缩略卡片；新增「一键多彩分支」与「还原默认色」；卡片类型与文字色/分区色均换成可视化胶囊或预设圆点，滑块定制细轨道；`⌘K` 面板增加虚化遮罩、类型圆点、`<mark>` 命中高亮与底部快捷键栏；画布切换清单显示父子缩进与卡片数；`#note-dialog` 改用无边框文档标题、`#help-dialog` 重排为四分组双栏网格；小地图去掉顶栏改为悬浮关闭钮并绘制分区色块与选卡高亮框；修复原位编辑启动时 `renderSelection()` 未隐藏旧选区栏的遮挡。

- **版本标记与备份**
  - Git 提交及标签：`v2.1.0`
  - 备份归档目录：`dist/releases/v2.1.0-b13/`（含签名桌面包、单文件离线 HTML、`RELEASE-NOTES.md`、`manifest.json` SHA-256 清单）

---

## [2.0.0] (Build 12) - 2026-11-25

- **更新了什么**
  - 全屏浮动工具岛重构、画布原位快速编辑、待办清单与进度胶囊、子画布下钻与面包屑导航、跨画布搜索、本机 AI/MCP 服务（[mcp/idea-canvas-mcp.mjs](mcp/idea-canvas-mcp.mjs)）及自动迁移旧版默认配色。
- **为什么更新**
  - 将画布从早期的传统侧边栏工具栏升级为全屏无限画布工作台，并打通本机 AI 工具直接读写与桌面/浏览器实时同步能力。
- **具体做了什么**
  - 对应提交：`68cd739`、`7d10e4c`（Git 标签 `v2.0.0`），升级桌面端至 `2.0.0 (12)` 并补充「关于想法画布」菜单与 `v2.0` 指南。
  - 基线归档：`dist/releases/v2.0.0-b12/`

---

## [1.3.4] - 2026-11-25

- **更新了什么**
  - 新增多布局排版引擎（向右逻辑图、中心双侧、上下树形、时间轴、分类矩阵、鱼骨图、自由摆放）、主题样式管理、卡片状态/标签/优先级筛选及分区框架功能。
- **为什么更新**
  - 支持从单纯自由连线过渡到结构化思维导图、项目分类矩阵和专题整理视图。
- **具体做了什么**
  - 对应提交：`1830b3b`（Git 标签 `v1.3.4`），扩展 `DiskWorkspace.swift` 数据校验、`build.sh` 与离线 HTML 排版引擎。

---

## [1.0.0] - 2026-11-24

- **更新了什么**
  - 初始化独立「想法画布」离线单文件 HTML 项目与 macOS `WKWebView` 桌面壳，建立 `build.sh` 独立签名打包脚本。
- **为什么更新**
  - 让离线 HTML 画布具备原生 Mac 应用窗口、本机持久化与浏览器回环同步能力。
- **具体做了什么**
  - 对应提交：`6c01c9a`、`4b851d4`。
