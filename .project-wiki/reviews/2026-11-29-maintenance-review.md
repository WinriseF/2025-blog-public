# 2025 Blog：功能、技术演进与维护性复盘

**日期：** 2026 年 11 月 29 日　**版本：** `main` / `3b0896b`　**用途：** 项目维护、功能回顾与后续接手

本篇以最近十次 Git 提交为主线，说明网站已经具备什么能力、近期为什么修改、功能背后使用什么技术，以及维护时真正需要关注哪些边界。当前尚未提交的本地文件访问改造另行记录，不混入已提交历史。

## 1. 先看结论

这个项目已经不只是个人博客。它同时承担内容阅读、视觉交互、媒体处理、文件管理、数据库浏览、开发会话审计、设备间传输和私人笔记等职责，实际上是一组共用站点外壳的浏览器应用。

最近十次提交不是一次大重构，而是六条功能线的演进：

- **文件工具：** ZIP 支持嵌套打开、更多预览格式和并行解压。
- **运行环境：** Next.js、React、Node.js 和相关工具链统一升级。
- **运营数据：** 增加按日累计的页面浏览量，依次接入全站和工具箱计数。
- **测量工具：** 修复手机版屏幕尺子，新增桌面与摄像头量角器。
- **展示体验：** 重做画廊，并把文字分类改为可访问的图标筛选。
- **世界时钟：** 接入多语言城市、国家和行政区搜索，避免一次下载全球地点数据。

近期的维护负担主要来自浏览器能力、共享组件、外部资源、跨页面状态和服务端接口之间的联系，而非单纯的代码行数增长。最近十次提交没有新增 npm 直接依赖的名称，但确实增加了地点数据等运行时依赖，也增加了浏览器权限、网络资源和状态清理方面的职责。

**最重要的已知问题仍然是 Codex Session 大日志处理。** 目前文件选择和持久化已经改进，但解析器仍保留过多原始 JSON 对象；这是一项明确待修复的功能问题，不是已经完成的优化。

## 2. 当前项目全貌

### 2.1 网站有哪些主要功能

| 功能领域 | 主要页面 | 实现方式与职责 |
| --- | --- | --- |
| 个人站点与内容 | `/`、`/about`、`/blog`、`/changelog`、`/projects`、`/share`、`/bloggers`、`/svgs` | 仓库内 Markdown、JSON 和静态资源；共用阅读、导航、主题及更新日志组件。 |
| 新闻与英语阅读 | `/news`、`/news/[date]`、`/news/english-reading` | 外部新闻资源、服务端列表分页、Markdown 阅读；英语阅读可使用用户自己的模型配置进行翻译。 |
| 视觉与时空 | `/pictures`、`/music`、`/calendar`、`/world-clock`、`/orbitalis`、`/game` | CSS/SVG/Canvas、Three.js、交互动画、天文与日历数据、共享音频播放。 |
| 私人笔记「墨栈」 | `/home` | PocketBase 用户认证、浏览器端加密、Markdown 笔记、同步与冲突处理。 |
| 文件快传 | `/t`、`/t/[code]`、`/t/lan/[roomId]`、Agent 回调、状态页 | EdgeOne 中转存储及清理；局域网使用 WebRTC 数据通道、Supabase 信令和可选本机 Agent。 |
| 客户端工具箱 | `/toolbox` 及各工具页面 | 本地文件处理、媒体压缩、代码和数据审查、测量等。多数工具的数据处理在浏览器或 Worker 内完成。 |
| 网站运营 | 访问统计、点赞、`/healthz`、新闻与更新日志 API | Next 路由处理器、Supabase 函数及数据库、部署与健康检查。 |

### 2.2 工具箱功能清单

工具箱目前注册了 12 个入口。这里的「本地」是数据处理边界，并不代表完全离线：部分 WASM、模型、编解码器和编辑器首次使用仍需要加载运行资源。

| 工具 | 用户可以做什么 | 核心技术 |
| --- | --- | --- |
| 快传 | 公开中转、局域网聊天与文件传输 | EdgeOne Blob、WebRTC、Realtime、可选原生 Agent |
| 媒体压缩 | 压缩图片、视频和 Office 文档 | Worker、WASM 编解码器、WebCodecs/Mediabunny、共享 ZIP 运行时 |
| 压缩包工具 | 打包、浏览 ZIP、预览、解压、打开内层 ZIP | zip.js、Blob、文件流、File System Access API、虚拟文件树 |
| Markdown 查看器 | 编辑、实时预览、复制和下载 Markdown | marked、共享 Markdown 渲染器、Shiki、Mermaid；当前工作区增加本地保存 |
| 人脸打码 | 在图像上选择或检测区域并应用遮盖 | Canvas、MediaPipe Tasks Vision / BlazeFace、浏览器本地图像处理 |
| 文本提取 | 从图片或 PDF 提取文字，查看识别区域 | PDF.js、OCR Worker、ONNX Runtime |
| 随机密码 | 生成满足选定条件的随机密码 | Web Crypto、浏览器本地计算 |
| 版本控制器 | 浏览本地文件、GitHub 或本机 Git/SVN 历史与差异 | Zustand、GitHub REST、Agent/WebTransport、Monaco、Pierre Diff |
| Codex Session 审计 | 分析命令、文件修改、Token、模型步骤、工具时间线及压缩导出 | JSONL、Worker、Acorn 静态分析、Tree-sitter WASM、Diff 查看器 |
| 数据库查看器 | 打开单个 SQLite 文件、浏览表与结构、执行只读查询 | SQLite WASM、Worker、按范围文件读取、OPFS 临时文件、TanStack 表格 |
| 屏幕尺子 | 实物校准、毫米刻度和双点测量 | 屏幕坐标、物理尺度换算、指针交互、CSS 和 SVG |
| 量角器 | 屏幕或相机取景下的角度测量 | SVG 几何、Pointer Events、媒体捕获、Canvas、Document Picture-in-Picture |

此外，`/toolbox/agent` 是原生 Agent 的连接与使用入口，回调页、传输状态页等属于辅助流程，不另计为上表的独立工具。

### 2.3 项目规模与技术层次

以下是当前工作区的源码快照（包含上一轮新增但未提交的本地文件模块）。仅统计 `src/` 内 TS、TSX、JS、CSS 等代码文件的物理行数；不计文章、JSON 数据、图片、WASM、依赖、构建产物。行数包括注释和空行，用于理解规模而不是评判代码质量。

| 位置 | 文件数 | 行数 | 含义 |
| --- | ---: | ---: | --- |
| `src/app/toolbox/` | 123 | 20,107 | 工具箱页面、操作面板、状态 Hooks |
| `src/app/` 其余部分 | 107 | 13,599 | 内容页面、交互场景、接口与其他路由 |
| `src/lib/` | 159 | 25,396 | 业务算法、Worker、数据适配、外部服务与协议 |
| `src/components/` | 34 | 3,478 | 跨页面共享 UI |
| `src/hooks/` | 14 | 1,631 | 共享浏览器行为与状态 |
| `src/` 其他部分 | 11 | 2,088 | 布局、样式及其他源码 |
| **合计** | **448** | **66,299** | 不包括测试和服务端独立函数 |

`src/app/` 中存在 39 个 `page.tsx` 路由文件（包含动态详情页和回调页，并非 39 个独立产品功能）。`package.json` 有 48 项运行依赖和 19 项开发依赖；此外还有未纳入 npm 锁文件的固定版本 CDN 运行时。

维护时可以按四层理解项目：

```text
页面与交互（src/app、src/components、src/layout）
    ↓
功能状态、文件访问、渲染控制（Hooks / Store）
    ↓
业务逻辑（src/lib、Worker、WASM、浏览器原生 API）
    ↓
数据与服务（仓库内容 / 本地文件 / IndexedDB / OPFS / 外部 API）
```

外部服务的职责需要分开理解：Netlify 是当前提交中的 Next.js 部署配置；Supabase 用于点赞、浏览量及 LAN 信令；EdgeOne 用于公开文件中转和定时清理；PocketBase 用于墨栈认证与数据服务；图片资源通常由独立资源仓库和 CDN 提供，音乐等资源有各自的托管来源。各工具还可能按需下载固定版本的浏览器运行时，而不是把文件内容上传给这些 CDN。

原有架构入口见 [ARCHITECTURE.md](../../ARCHITECTURE.md)，按职责分组的长期维护资料见 [Project Module Guide](../INDEX.md)。

## 3. 最近十次 Git 提交总览

范围从 `791751d`（最早一条的父提交）之后，到 `3b0896b` 为止。以下时间为 Git 提交记录的北京时间，不等同于生产部署时间。当前 HEAD 与本地 `origin/main` 引用对齐。

| 时间 | 提交 | 改动主题 | 文件 | 新增 / 删除行 |
| --- | --- | --- | ---: | ---: |
| 11-28 15:02 | `3b0896b` | 世界时钟多语言地点搜索 | 7 | +485 / −10 |
| 11-20 19:16 | `8bf49ac` | 画廊图标分类与提示 | 2 | +43 / −19 |
| 11-20 19:02 | `311831c` | 六种随机挂画样式与图片预览重构 | 11 | +658 / −464 |
| 11-20 15:27 | `c0e7703` | 新增桌面及摄像头量角器 | 9 | +801 / −8 |
| 11-20 12:49 | `4f3417d` | 修复竖屏手机尺子控件 | 2 | +7 / −1 |
| 11-19 22:57 | `1e1492c` | 工具箱累计浏览量 | 5 | +36 / −11 |
| 11-19 22:46 | `2155875` | 关于页显示全站累计访问 | 4 | +33 / −10 |
| 11-19 22:35 | `d6fa042` | 按日记录页面浏览量 | 11 | +144 / −1 |
| 11-19 14:51 | `a7a4d26` | 升级框架、依赖与 Node 24 | 10 | +564 / −652 |
| 11-19 14:12 | `8e3c632` | 嵌套 ZIP、预览扩展、并行解压 | 8 | +203 / −54 |

**统计解读：** 逐次提交累计为 +2,974 / −1,230 行；以 `791751d..3b0896b` 两端直接比较，共涉及 56 个不同文件，+2,932 / −1,188 行，净增 1,744 行文本。此外新增一张 68,854 字节的画廊装饰 WebP 图片。锁文件本身贡献了 +535 / −624 行；排除锁文件后，区间净增为 1,833 行。`src/` 路径下的净增为 1,561 行（此处 Git 统计也包含修改的 JSON）。

这段历史中，量角器是最大的一次纯功能新增；画廊则包含明确的旧实现替换，删除了 407 行旧随机布局。访问统计虽然拆为三次提交，却是同一个前端、API 和数据库功能的连续演进，不应当当成三个独立系统。

## 4. 十次提交的功能与技术详解

### 4.1 ZIP：嵌套压缩包、预览与并行解压

**`8e3c632` · 2026-11-19 14:12 · 8 文件，+203 / −54 行**

**用户体验。** 原有 ZIP 浏览和基础预览继续保留。本次增加双击或点击箭头打开内层 ZIP，返回上一级时保留父级搜索、勾选和密码；增加 PDF、字体样张等预览，扩展图片、音视频、文本类型识别，并修复部分旧 ZIP 的中文文件名乱码。批量解压由逐个写入改为最多同时写入 4 个文件。同名目标文件的规则从跳过变为成功写入后覆盖，界面也明确提示了这项行为。

**技术实现。**

- `ZipExtract` 以同一个组件递归承载内层 Archive：父视图隐藏但保持挂载，父级状态不必重新创建；退出时关闭对应的 ZIP Reader。
- 通过 `BlobReader` 和 ZIP 条目 API 实现按条目读取。文本预览采用 2 MiB 限制；其他预览以及直接打开内层 ZIP 采用 64 MiB 限制，超过时仍可先保存再独立打开。这里的预览限制不是原生目录流式解压的文件总量限制。
- 字体使用浏览器 `FontFace` 加载样张；PDF 使用原生预览，音视频使用浏览器播放器，图片和文本复用已有查看器。创建的字体和 Object URL 在退出时清理。扩展名识别并不意味着所有浏览器都能解码对应媒体。
- 对没有 UTF-8 标志的部分 ZIP 文件名，先尝试严格 UTF-8，再在符合条件时尝试 GB18030/GBK，保留 zip.js 的 CP437 回退。搜索、预览、真实输出路径使用统一的解码结果。
- 解压先创建目录，再用共享迭代器与最多 4 个写入任务处理文件；规范化路径存在大小写或 Unicode 冲突时降为串行。`AbortController` 负责取消和传播失败，成功关闭 `createWritable()` 后才完成文件替换。已成功写入的其他文件不会因为后续失败自动回滚。

**维护入口：** [zip-extract.ts](../../src/lib/zip-extract.ts)、[zip-runtime.ts](../../src/lib/zip-runtime.ts)、[file-preview-type.ts](../../src/lib/file-preview-type.ts)、[ZIP 页面](../../src/app/toolbox/zip/)。测试新增 [zip-filename.test.ts](../../tests/toolbox/zip-filename.test.ts)，覆盖未标记中文文件名，以及不能误判的 ASCII、显式 UTF-8 和西文文件名情形。

**维护重点：** ZIP 的打包、解压、内存中的预览与本地磁盘写入是不同流程。不要因为解压实现了并行，就把打包或其他大文件处理一律改为并行。ZIP 运行时也被 Office 和图片批量结果打包复用，更新它需要一起关注这几个场景。

### 4.2 运行环境：Node 24 与框架工具链升级

**`a7a4d26` · 2026-11-19 14:51 · 10 文件，+564 / −652 行**

这是一次运行环境、构建与依赖版本对齐，而不是用户功能重写。

| 项目 | 升级前 | 升级后 |
| --- | --- | --- |
| Netlify Node 环境 | 22 | 24 |
| Next.js | 16.3.8 | 16.4.6 |
| React / React DOM | 19.2.1 / 19.2.1 | 19.3.1 / 19.3.1 |
| TypeScript | 5.9.3 | 5.9.3（未变） |
| pnpm | 11.7.0 | 11.7.0（未变） |
| `@types/node` | ^20 | ^24.19.2 |
| DOMPurify | 3.4.16 | 3.4.18 |
| Browserslist override | 4.28.7 | 4.29.6 |
| 外部 zip.js 运行时 | 2.8.59 | 2.25.0 |
| Vitest | ^4.1.10 | ^4.1.12 |
| Prettier | ^3.6.2 | ^3.10.1 |

同时更新 React 类型、Tailwind / PostCSS、Tailwind 插件、Netlify Next 插件、`tailwind-merge`、覆盖率工具和 `baseline-browser-mapping` 等版本，增加 `mermaid>dompurify` 的明确覆盖版本。Netlify hoist 配置从 `PNPM_FLAGS` 调整为 `pnpm_config_shamefully_hoist`。相关 README、运维 Wiki 和第三方声明一并更新。

**维护入口：** [package.json](../../package.json)、[pnpm-workspace.yaml](../../pnpm-workspace.yaml)、[pnpm-lock.yaml](../../pnpm-lock.yaml)、[netlify.toml](../../netlify.toml)、[next.config.ts](../../next.config.ts)、[Operations](../modules/operations.md)。

**维护重点：** React 与 React DOM 必须保持同版本。Next 当前配置使用 Turbopack、React Compiler，且生产构建不忽略 TypeScript 错误；SQLite WASM 同源资源、ONNX external-WASM 入口及 Codex 浏览器模块别名是已有构建边界。维护时以安装版本的 `node_modules/next/dist/docs/` 和项目说明为准。CDN 的 zip.js 不在 npm lock 中，固定版本也需要在第三方声明中同步维护。这次提交的锁文件变动占 1,159 行 diff，不能把它当作业务复杂度增长。

### 4.3 访问统计第一步：记录每天的页面浏览次数

**`d6fa042` · 2026-11-19 22:35 · 11 文件，+144 / −1 行**

**用户体验。** 站点开始拥有最小化的流量统计能力。统计对象是页面浏览次数（PV），不是独立访客数；刷新或再次进入均可增加计数。

**技术实现。** 全局 `PageView` 使用 Next 的 `usePathname` 监听路由，仅在生产环境且当前域名属于配置的正式站点时上报。文章详情只有在文章成功加载后由详情页上报，避免根布局与文章重复上报或把未找到的文章计入；从浏览器前进/后退缓存恢复页面时也会上报。上报采用 `fetch` 的 `keepalive`，并设置不发送 Referer 的策略。

前后端复用 `page-key.ts` 进行页面键规范化与校验。普通页面使用明确的路由键，文章保留合法的文章标识，取件码和 LAN 房间地址归并到 `/t/[code]`、`/t/lan/[roomId]` 路由模板；应用发送的统计负载不含原始取件码、房间标识、访客 ID 或查询参数。

Supabase Edge Function 接收页面键，校验后由服务端调用数据库函数。`page_views_daily` 表仅保存三个业务字段：`day`、`page_key`、`views`。以（日期、页面键）为联合主键，使用 SQL UPSERT 原子累加，以北京时间（Asia/Shanghai）划分日期。表启用 RLS，普通匿名及认证角色不直接读写，由服务端角色访问。

**维护入口：** [page-view.tsx](../../src/components/page-view.tsx)、[page-key.ts](../../supabase/functions/_shared/page-key.ts)、[page-view Edge Function](../../supabase/functions/page-view/index.ts)、[创建日统计表的 migration](../../supabase/migrations/20261119143444_create_page_views_daily.sql)、[page-key.test.ts](../../tests/page-view/page-key.test.ts)。

**边界：** 这是不进行访客身份识别的累计计数。公开统计入口并不证明访问者是真人，应用的统计字段也不能代表平台基础设施日志绝对不存在 IP 等数据。本篇没有查询生产数据库或验证生产发布状态。

### 4.4 访问统计第二步：关于页显示全站累计浏览量

**`2155875` · 2026-11-19 22:46 · 4 文件，+33 / −10 行**

在 `/about` 的更新日志链接下增加「全站累计访问 N 次」。新建 `total_page_views()` 数据库函数，将 `page_views_daily.views` 求和；Edge Function 增加 GET 读取能力，成功响应设置 30 秒缓存。前端使用已存在的 SWR 请求和缓存数据，按中文数字格式展示，数据尚未获得时不显示错误数字。

**技术意义：** 写入日统计与读取汇总值共用同一个数据模型，不需要创建第二份总站计数表，也不需要在客户端维护累计值。

**维护入口：** [总访问量 migration](../../supabase/migrations/20261119144406_total_page_views.sql)、[关于页](../../src/app/about/page.tsx)（当前版本已由下一次提交抽取为共享组件）。

### 4.5 访问统计第三步：工具箱累计浏览量与组件复用

**`1e1492c` · 2026-11-19 22:57 · 5 文件，+36 / −11 行**

在 `/toolbox` 标题下增加工具箱累计访问量。`PageViewCount` 统一原有关于页和新增工具箱展示逻辑，避免两个页面重复实现 SWR 请求。GET 请求通过 `scope=toolbox` 选择 `toolbox_page_views()`，其统计范围包括 `/toolbox`、工具箱子页面和快传相关路由模板。

三次提交合并后的完整数据流：

```text
正式站点 / 文章详情
    → PageView → 规范化页面键 → POST Edge Function
    → increment_page_view() → page_views_daily

关于页 / 工具箱
    → PageViewCount（SWR） → GET Edge Function
    → total_page_views() / toolbox_page_views() → 浏览量数字
```

**维护入口：** [page-view-count.tsx](../../src/components/page-view-count.tsx)、[工具箱入口](../../src/app/toolbox/toolbox-client.tsx)、[工具箱访问量 migration](../../supabase/migrations/20261119145508_toolbox_page_views.sql)。

**维护重点：** 后续新建统计页面时，记得检查页面键范围及测试；增加新工具不需要新建统计表。数据库 migration 和函数需要部署与前端对应的版本，本地 TypeScript 检查不能证明线上的统计已生效。

### 4.6 屏幕尺子：修复手机竖屏控件

**`4f3417d` · 2026-11-20 12:49 · 2 文件，+7 / −1 行**

竖屏且宽度不超过 640px 时，尺子的操作栏使用 90° 旋转及基于视口高度的宽度计算。问题并不止是 CSS：旋转后元素的 `getBoundingClientRect().width` 与未变换的 `offsetWidth` 含义不同，共用的 `SelectMenu` 改为取两者中较大的宽度，并继续限制菜单不超出视口。

**维护入口：** [ruler.module.css](../../src/app/toolbox/ruler/ruler.module.css)、[select-menu.tsx](../../src/components/select-menu.tsx)。

**维护重点：** 这是一次小范围、有明确问题的修复，没有改变屏幕尺子的校准和测量算法。但 `SelectMenu` 是共享组件，也服务其他页面，不能只验证旋转尺子而忽略普通未旋转的下拉菜单。

### 4.7 新工具：交互式量角器

**`c0e7703` · 2026-11-20 15:27 · 9 文件，+801 / −8 行**

新增 `/toolbox/protractor`。用户可移动圆心、旋转基准边和测量边，调整 0–180° 夹角，缩放尺面、复位，使用 ± 按钮以 0.1° 步长调整，或通过桌面小窗和手机摄像头取景进行测量。按钮支持长按重复；角度读数不需要屏幕的毫米尺寸校准。

量角器实际包含三层能力：

| 层次 | 采用的技术 | 作用 |
| --- | --- | --- |
| 几何和交互 | SVG 刻度与圆弧、三角函数、`atan2`、Pointer Events、Pointer Capture | 以圆心和方向计算夹角、实现拖动及细调；刻度组合为少量 SVG Path。 |
| 相机取景 | `getUserMedia`、`MediaStream`、`video` | 请求环境摄像头，画面上叠加尺面；支持暂停、继续、结束取景。 |
| 桌面取景 | Document Picture-in-Picture 或弹出窗口、`getDisplayMedia`、Canvas | 小窗中用户授权共享整个显示器，将屏幕对应区域映射到测量背景。 |

桌面小窗并不是操作系统的原生透明叠加层。`screen.js` 会识别四角的彩色定位标记，从缩小后的捕获画面估算小窗位置和比例；用 Canvas 缓存和裁剪排除小窗自身及周围区域，避免自我捕获造成的递归画面。优先检查已知标记附近区域，必要时重新全屏搜索；定位丢失时保留已有背景并提示。视频帧回调、定时器、媒体轨道和 Canvas 缓冲在退出时清理。

为了给测量操作让出完整视口，本次还将 `/toolbox/ruler` 和 `/toolbox/protractor` 归到全屏测量页面的共享布局例外：隐藏常规导航、悬浮音乐控件与相应背景、点击效果等，同时保留站点主题。工具箱注册和访问统计白名单都增加了新路径。

**维护入口：** [protractor.tsx](../../src/app/toolbox/protractor/protractor.tsx)、[screen.js](../../src/app/toolbox/protractor/screen.js)、[protractor.module.css](../../src/app/toolbox/protractor/protractor.module.css)、[共享布局](../../src/layout/index.tsx)、[音乐播放器](../../src/components/music-player.tsx)。本次更新了页面键测试，未新增量角器定位或相机交互的专项自动化用例。

**维护重点：** 桌面小窗、显示器共享、摄像头都依赖浏览器能力和显式授权，必须保留不支持或取消时的正常回退。0.1° 是读数与控制步长，不是对物理对象或相机透视条件下测量精度的保证。优先在不同 DPI、窗口缩放、摄像头/权限状态下验证，而不是将复杂度搬到全局布局中。

### 4.8 画廊改版：收藏墙与共享图片查看器

**`311831c` · 2026-11-20 19:02 · 11 文件，+658 / −464 行**

原先的 `random-layout.tsx`（407 行）被移除，改成更明确的 `GalleryWall` 组件和路由专属 CSS。页面采用收藏墙式展示：每组最多五件作品，挂法有挂轨、图钉、夹子、纸张、胶带和画框六种；挂法随机，但资源列表仍保持原来的顺序。作品数据增加标题、分类、图片宽高，墙面材质和窗光采用两项小型本地装饰资源。

**技术实现。**

- `/pictures/page.tsx` 恢复为负责 Metadata 与数据输入的页面入口，交互留在 `GalleryWall` 客户端组件。
- 挂法通过作品 ID 分配，每轮从六种未使用挂法中随机选择，避免默认每件作品都使用同一种样式；作品筛选和挂法分配分离。
- 图片复用 `OptimizedImage` 和 `getAssetUrl()`，首张优先加载，其余按需懒加载；单图作品可在当前筛选出的单图作品间翻页，多图作品在该作品内部浏览。
- 共用 `ImagePreviewDialog` 从普通遮罩层改为通过 Portal 挂载的原生 `<dialog>` 和 `showModal()`，加入键盘左右切换、Esc 关闭、焦点循环、触摸滑动，以及现有缩放/拖动功能。滑动切换只在未放大、单指的条件下启用。
- 画廊接管自己的墙面背景；小屏导航卡片在 `/pictures` 执行特殊定位，避免挡住分类区。

**维护入口：** [gallery-wall.tsx](../../src/app/pictures/components/gallery-wall.tsx)、[wall.module.css](../../src/app/pictures/wall.module.css)、[作品数据 list.json](../../src/app/pictures/list.json)、[image-preview-dialog.tsx](../../src/components/image-preview-dialog.tsx)。

**维护重点：** 画廊本身通过替换旧布局减少了一部分混杂代码，但图片查看器是共享能力，同时被 Markdown 文章、OCR、LAN 聊天、ZIP 和版本控制器使用。弹窗修改要按共享组件的影响范围验证，而非只看画廊。照片内容与效果装饰资产也应继续分开管理；目前两项墙面装饰资源位于 `public/images/gallery/`，站点作品图仍走既有资源路径。

### 4.9 画廊筛选：图标和可访问提示

**`8bf49ac` · 2026-11-20 19:16 · 2 文件，+43 / −19 行**

将文字分类按钮改为已有 Lucide 图标组件，包括全部、风景、绘画、游戏、电影，并给未知分类提供通用图标。按钮尺寸为 44×44 CSS 像素，通过 `aria-label`、`aria-pressed` 表达实际名称和选择状态；CSS 的 `::before` 使用标签内容，在键盘聚焦和支持悬停的设备上显示文字提示。

本次没有改变作品数据、分类过滤规则、挂法分配或预览流程，没有新增依赖。新增分类时可先在 `list.json` 增加分类值，再决定是否补专用图标；默认图标仍然可用。

**维护入口：** [gallery-wall.tsx](../../src/app/pictures/components/gallery-wall.tsx) 中的 `categoryIcons` 与 [wall.module.css](../../src/app/pictures/wall.module.css) 中的 `.filters`。

### 4.10 世界时钟：多语言国家、行政区和城市搜索

**`3b0896b` · 2026-11-28 15:02 · 7 文件，+485 / −10 行**

世界时钟从主要通过地球坐标选择地点，扩展为可以直接搜索国家、行政区和城市。支持中文、英文、拼音、别名及国家代码；结果显示位置和当地时间，点击后将三维地球视角对准该地点，并保留正常的地球交互和太阳时信息。

最重要的技术选择是：**不把全球地点大数据集打进 Next.js Bundle，也不在打开页面时下载全部城市。** 使用独立数据包 `@winrisef/world-cities@0.1.138`（许可证与数据来源见第三方声明），由 jsDelivr 提供，失败时使用 UNPKG。

一次地点查询的数据流：

```text
打开搜索：加载 countries.json
    ↓
规范化输入：汉字、拼音、英文大小写 / 重音、空格及别名
    ↓
按前缀计算 128 个搜索分片之一（search/<bucket>.json）
    ↓
匹配候选国家 → 按国家获取 regions/<id>.json 与 cities/<id>.json
    ↓
精确 / 前缀、行政区、国家及城市类型排序 → 显示少量结果
    ↓
选择地点 → 地球相机定位 + 地点的 IANA 时区
```

- 初始国家批量上限为 8，初始结果上限为 40；模糊而覆盖国家过多的短输入提示继续输入，而不是下载几十个国家的数据。用户点击「更多结果」再扩大范围。
- 中文搜索以首个汉字、其他搜索以前两个规范化字符计算分片；匹配采用 Unicode 规范化和确定性的精确/前缀排序，不引入新搜索框架。精确搜索一个国家时，优先展示首都和当前 UTC 偏移不同的城市，同时保留同名行政区匹配。
- `Map<string, Promise<unknown>>` 缓存同一数据分片的加载请求和结果；失败清除缓存项以允许重试。地点搜索界面使用 180 ms 防抖，处理中文输入法组合状态、过期结果、键盘选择、点击外部关闭，结果时钟按分钟更新并复用相同时区的计算。
- `solar.ts` 的 `getWorldClockReading()` 新增可选标准时区参数。选择城市时使用数据集提供的 IANA 时区（例如西藏城市使用 Asia/Shanghai）；直接点击地球坐标时依旧使用坐标时区查找。标准时间与根据经度、均时差计算的太阳时保持分工。

**维护入口：** [places.ts](../../src/lib/world-clock/places.ts)、[place-search.tsx](../../src/app/world-clock/place-search.tsx)、[world-clock-client.tsx](../../src/app/world-clock/world-clock-client.tsx)、[solar.ts](../../src/lib/world-clock/solar.ts)、[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)。新增 [places.test.ts](../../tests/world-clock/places.test.ts) 的六组用例，覆盖按需加载与缓存、中英文与拼音、行政区、美国时区排序、中国边界城市的标准时、同名国家/行政区和扩展结果。

**维护重点：** 数据包的分片格式、字段和版本需要与搜索端保持一致；升级数据包要验证搜索、时区和 CDN 兼容。现有测试使用模拟数据，不是对所有全球城市或在线 CDN 的完整验证。当前已完成的 Promise 缓存保留在浏览器的 JS 模块中；除非真实使用表明不必要的分片驻留成为问题，不宜先加入复杂的全局城市数据库或缓存治理系统。

## 5. 当前未提交的本地文件能力改造

这是最近十次提交之外、截至本篇记录时已经存在于工作区的工作。涉及 15 个已跟踪文件（+374 / −356 行）及 9 个新增文件（共 1,231 行），合计 24 个文件，+1,605 / −356 行；不含本复盘文档。

### 5.1 设计：共享文件来源，不共享业务解析器

之前各工具分别实现文件选择、拖入、目录读写和状态控制。本轮通过一套 `LocalEntry` 文件来源抽象，把这些通用入口整合后交给各工具自己的解析、编辑和工作台。

```text
文件选择 / 目录选择 / 拖入 / 普通 input 回退
    → source.ts：统一 LocalFile、LocalDirectory 与 getFile()
    → useLocalFiles：权限、选择、记忆、刷新、解绑
    → storage.ts：IndexedDB 来源绑定与 Codex 轻量摘要
    → useLocalDocument / BrowserDirectory / Session Worker
    → Markdown / SQLite / 版本控制 / Codex 各自的业务能力
```

| 共用文件 | 职责 |
| --- | --- |
| [source.ts](../../src/lib/local-files/source.ts) | 包装原生句柄、普通 File 和旧版拖入条目，按需读文件、遍历目录、分页元数据并发控制。原生拖入句柄在事件同步阶段捕获。 |
| [use-local-files.ts](../../src/hooks/use-local-files.ts) | 管理当前来源、已记忆来源、权限判断、恢复访问、刷新、解绑和不同工具的选择模式。 |
| [use-local-document.ts](../../src/hooks/use-local-document.ts) | 管理单个选中文件的读取、取消、目录浏览和上次路径。 |
| [storage.ts](../../src/lib/local-files/storage.ts) | IndexedDB `toolbox-local-files`：`sources` 保存句柄，`session-summaries` 保存 Codex 派生摘要。 |
| [text-file.ts](../../src/lib/local-files/text-file.ts) | UTF-8 文本解码、BOM/换行保留、写入前对比原始快照，避免覆盖其他程序的新内容。 |
| [local-file-actions.tsx](../../src/components/local-file-actions.tsx) / [local-file-browser.tsx](../../src/components/local-file-browser.tsx) | 通用操作按钮、恢复提示、目录内搜索、按 96 项分页的文件浏览。 |

### 5.2 四个工具实际支持的范围

| 工具 | 选择及记忆行为 | 业务边界 |
| --- | --- | --- |
| Codex Session 审计 | 支持一个 JSONL 或多个文件/目录；单个原生目录可持久绑定，临时文件导入不覆盖目录记忆；递归发现 `.jsonl` | 单个 JSONL 进入详情，批量文件进入汇总；缓存按来源 ID、相对路径、大小、修改时间和摘要版本复用。审计及压缩不写入 Codex 原始日志。 |
| 版本控制器 | 本地单文件、目录、拖入；默认记忆原生目录，临时文件不替换绑定 | `BrowserDirectory` 适配本地文件浏览；原生授权后才编辑现有文本。GitHub、Agent 的 Git/SVN 历史与浏览器文件权限保持不同边界，`.git`、`.svn` 不作为普通浏览目录。 |
| Markdown 查看器 | 支持文件和目录、记忆原生文件或目录内上次路径；已有目录绑定时单文件可临时打开 | 继续预览、复制、下载；拥有真实文件句柄时可请求写入权限并保存原文件。未保存草稿的切换确认、外部修改检测、BOM/CRLF 保存是关键行为。 |
| 数据库查看器 | **单文件模式**，记忆真实 SQLite 文件，拒绝目录或多文件导入；旧目录绑定不恢复 | `useLocalFiles('database', true, 'single-file')`，不提供目录选择/浏览。SQLite 的只读 Worker、范围读取和查询机制保持不变。 |

普通 `<input type="file">` / `webkitdirectory`、旧拖入 API 仍有回退，不会把一次性的 File 快照伪装成可永久访问的句柄。原生句柄能否自动恢复还取决于浏览器的实际授权状态；解绑仅取消本地关联，不删除用户文件。

本次还将 ZIP 文本预览引用的 `decodeText()` 移到共享文本模块，但没有改变 ZIP 的句柄持久化模式。共享文本读取默认限制为 2 MiB；Markdown 调用时显式使用 `Infinity`，仍然整文件解码，不是面向数 GB 日志的流式方案。数据库则仍遵循单个完整、已关闭且未加密 SQLite 文件的既有约束（最大 20,000,000,000 字节），没有因为文件选择方式改变而变成可写数据库编辑器。

验证资料来自上一轮交接：TypeScript 通过、Vitest 595 项通过且 1 项跳过，四项工具浏览器交互、2,048 文件分页以及 SQLite 单文件拒绝目录/多文件的检查通过。仓库中对应的新增用例是 [source.test.ts](../../tests/local-files/source.test.ts) 和独立浏览器脚本 [browser.mjs](../../tests/local-files/browser.mjs)。这不是本篇重新执行的测试，也不能据此推断每个历史提交都独立测试通过。

### 5.3 尚未修复的重点：Codex 大日志与 Token 口径

此前对真实日志的只读扫描快照为 61 个 JSONL 文件、146,865 条记录、约 6.18 GB（5.76 GiB）；最大的单个 Session 约 4.97 GB，最大一条 JSONL 约 71.2 MiB。`compacted` 历史快照占全部日志约 78.62%，大量是重复保存的 Base64 图片。该快照随实际会话继续增长可能变化。

在目前 [jsonl-reader.ts](../../src/lib/codex-session/jsonl-reader.ts) 中，虽然文件以 `ReadableStream` 和 `TextDecoder` 分块读取，但所有原始解析对象仍然进入 `envelopes` 数组，直到整份文件读完。Worker 避免阻塞页面，不会消除随原始内容增长的内存驻留；汇总、单个详情、压缩扫描和导出都有这条共同路径。

此外，[token-usage.ts](../../src/lib/codex-session/token-usage.ts) 当前只统计 `event_msg/token_count`。此前只读抽查 11 个小日志，发现 187 条新 `token_usage_record`，其中 185 条可与旧格式的有效累计/单步用量匹配，另有 2 个模型步骤在抽样时尚无对应旧格式记录。直接忽略新格式会遗漏；直接把两种记录相加又会重复。这是独立于文件访问的统计口径问题。

**已经分析但尚未实施的方案：** 逐条原生 JSON 解析并释放大型正文，只保留统计所需的轻量字段、跨调用关联状态和 `SourceRef`；工具输出及补丁按需读取；单独适配压缩扫描/导出；合并两种 Token 记录并升级摘要缓存版本。不为此重写所有现有分析器，也不创建全局图片去重数据库。详细验证须包含真实目录、同等规模合成日志的内存曲线、原有源字节定位、文件异常诊断和四种 Worker 路径。

当前工作区只改了文件入口、汇总缓存和相关界面，没有实施上述 JSONL 解析器或 Token 修正，不能把句柄功能通过测试理解为 5.76 GiB 的处理问题已解决。

## 6. 项目为什么越来越难维护

### 6.1 功能边界已经从内容站扩展到多个应用

以下按各功能明确的页面目录与库目录统计，不含共享组件、测试；LAN 行仅统计核心库。它们展示了遇到问题时应该优先定位的边界。

| 功能 | 文件数 | 代码行数 | 主要复杂性 |
| --- | ---: | ---: | --- |
| LAN 传输核心 `src/lib/lan-transfer/` | 38 | 8,321 | 会话、信令、连接恢复、持久化、传输调度和 Agent 协议 |
| Codex Session 页面 + 库 | 48 | 7,580 | 原始记录、静态分析、跨记录关联、统计、Worker 内存 |
| 版本控制器页面 + 库 | 34 | 5,564 | 本地文件、GitHub、Agent、Diff、编辑、多个状态源 |
| 数据库查看器页面 + 库 | 20 | 3,589 | SQLite WASM、文件范围读取、只读查询、临时文件及 UI |
| 世界时钟页面 + 库 | 7 | 1,637 | 3D 场景、太阳时、地点数据与异步资源 |
| 量角器页面 | 4 | 785 | 几何交互、媒体权限、屏幕定位与资源清理 |

这些复杂性并非都能通过拆文件消除。比如 LAN 的恢复协议与 SQLite 的只读文件访问都有真实状态和资源生命周期要求；盲目统一全部工具的业务状态会让独立应用反而互相影响。

值得保留的优点是：项目已经将不少复杂实现放到 `src/lib`、专用 Worker 与独立路由中，压缩、图片预览、文件访问和 Token 计算已有一定复用基础，并非所有功能都堆在首页组件里。应当从现有模块边界继续维护，而不是以删行数为唯一目标。

### 6.2 最明显的耦合：一个新页面需要修改多个全局位置

新增量角器不只是增加四个页面文件，还同时修改了工具箱入口、共享布局、音乐播放器、统计白名单和测试。画廊改版同样触及共享导航、背景和图片弹窗。这说明现在的页面行为分散在多个注册点：

| 全局位置 | 当前负责的事情 |
| --- | --- |
| `toolbox-client.tsx` | 工具箱入口、名称、描述和图标 |
| `src/layout/index.tsx` | 全局主题、导航、背景、滚动和测量类页面例外 |
| `music-player.tsx` | 音频播放器及特定页面的悬浮控件显示 |
| `nav-card.tsx` | 导航位置、特定页面的布局适配 |
| `supabase/functions/_shared/page-key.ts` | 可统计页面及参数化路由的规范化 |

这会增加新增功能的遗漏概率。比较直接的缓解方式是给新页面维护一个简短的入口与全局行为清单；确实重复的页面展示条件可逐步归并到同一个小型定义中，但统计白名单仍是独立的服务端数据边界，不应与视觉配置混成一个万能注册系统。

### 6.3 共享能力的修改会影响多个功能

| 共享能力 | 当前使用者及影响 |
| --- | --- |
| `ImagePreviewDialog` | 画廊、Markdown 图片、OCR、LAN 聊天、ZIP、版本控制。焦点、触摸、关闭与缩放问题需要按这些主要调用场景判断。 |
| `SelectMenu` | 屏幕尺子等多种工具。旋转控件的修复也会改变普通弹出菜单的宽度计算。 |
| `zip-runtime.ts` | ZIP 打包/解压、Office 压缩、图片结果打包。CDN 版本升级影响所有消费者。 |
| `local-files` | Codex、版本控制、Markdown、SQLite；文件来源可以复用，业务数据解析和可写权限仍保持各自的边界。 |
| `useMarkdownRender` / Markdown 渲染器 | 文章、Markdown 工具、关于页以及其他阅读场景；不同入口可有不同 Worker 策略。 |

复用本身是优点，问题在于测试范围和维护者对使用者的认知。建议保留这些已经存在的共享实现，明确其调用者和各自差异，不为每个页面复制一套相似组件。

### 6.4 浏览器本地处理的真正难点是资源生命周期

大型数据不能仅凭使用 Worker 就认为内存已经可控；同样，使用浏览器可写流也不代表可以忽略取消、文件冲突和实际保存完成状态。

目前已经有几类具体的处理方式需要保持区别：

- SQLite：源文件按范围读取，查询临时数据可存入 OPFS，不将整个数据库复制进内存。
- ZIP：元数据树和流式磁盘写入，与必须生成 Blob 的预览/内层 ZIP 区分开。
- 图片、视频和 Office：编码器及各自的任务并发、资源大小与安全清理边界不同。
- Codex：现在仍存在原始 JSON 对象全量驻留问题，应先修复数据生命周期。
- 本地编辑器：文件句柄的授权与用户主动发起保存是两件事；文本快照、草稿与外部内容冲突不能用一个「已打开」状态代替。

很多功能依赖 File System Access、WebRTC、WebTransport、屏幕/摄像头授权、Canvas、WASM、OPFS 或浏览器编解码能力。因此产品需要有清晰的可用浏览器范围与回退，而不是为了追求一个看似统一的接口，把本来不同的能力强行统一。

### 6.5 依赖版本与外部资源是第二套发布系统

当前 npm 版本之外，还有 ZIP CDN、图像编解码 WASM、全球城市数据、编辑器加载、模型资源、远端图片与新闻数据等外部来源。框架和 lockfile 固定，并不意味着这些外部资源的可用性已经被验证。

已有 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) 是正确的集中版本与来源入口。维护过程中应继续固定实际使用的资源版本、更新对应声明，在真正更换共享 CDN 运行时或数据结构时验证对应功能。通常不需要另建依赖管理框架，也不需要把所有外部资源一律搬进主应用 Bundle。

### 6.6 文档和测试已经有基础，但跟不上部分近期变更

项目已经具备根架构入口与九份模块文档、112 个 `tests/**/*.test.*` 命名的测试文件，以及 6 份 `tests/e2e/*.spec.ts` 浏览器场景。Vitest 配置以 Node 环境运行 `.test.*` 用例，E2E `.spec.ts` 和独立 `browser.mjs` 不会被该配置自动执行。

目前可核对的文档缺口：

- `ARCHITECTURE.md` 的架构快照日期仍为 2026-10-13，Supabase 的描述没有纳入新页面浏览量功能；README 的模块数量仍写为八个，现有索引实际有九个模块。
- 世界时钟长期文档描述了地球与太阳时，但尚未记录新城市数据的分片契约、国际化搜索与 CDN 版本。
- 新量角器、画廊和浏览量三项近期功能尚未在原模块 Wiki 中形成对应维护说明；画廊与测量页面引入的共享布局例外容易散落在代码中。
- ZIP 的长期文档已有本次嵌套、预览和解压行为说明；当前未提交的本地文件来源模块尚未归档。Codex 现有文档中基于 `token_count` 的口径也需要在实际完成新格式处理之后更新。

从提交证据看，近期的测试新增重点是页面键、ZIP 文件名、世界时钟地点查询；量角器屏幕定位和相机流程、画廊共享弹窗没有随对应提交新增同类专项用例。现有单元测试的数量不能直接等同于 UI、权限和生产服务覆盖。

## 7. 建议的维护优先级

| 优先级 | 工作 | 为什么先做 | 建议范围 |
| --- | --- | --- | --- |
| P0 | 修复 Codex Session 大日志内存与新 Token 统计 | 已出现真实 Chrome 标签页崩溃，统计也有新格式遗漏 | 先改变原始记录保留方式，复用已有分析器，按需读取大字段；完成四条 Worker 路径的验证。 |
| P1 | 固化本地文件访问改造的边界和说明 | 当前工作区横跨四个工具，若后续修改忘记不同绑定/只读/写入语义，容易回归 | 保留共享来源层，明确 SQLite 单文件、Markdown 保存、版本控制 Agent 分工和 Codex 摘要缓存。 |
| P1 | 补齐近期功能的模块导航与短技术说明 | 当前 README、项目 Wiki 和实现逐渐不同步 | 根据本篇事实更新对应模块，而不是创建多个描述同一功能的长文档。 |
| P1 | 增加少量高价值的真实浏览器回归检查 | 部分新增功能依赖权限、窗口/媒体、CDN 和共享弹窗；纯 Node 测试不能覆盖 | 优先覆盖画廊/ZIP 共用图片窗口、量角器关闭/授权、文件权限恢复、新旧 Token 及大日志。 |
| P2 | 收敛重复的路由展示例外 | 新增工具需要在多个全局文件同步行为 | 有具体重复时提取小型公共定义；保持各工具业务代码和统计校验独立。 |
| P2 | 随实际维护任务整理大型文件 | 部分页面、CSS 和运行时状态文件达到数百行，阅读成本较高 | 如 `world-clock-client.tsx`（843 行）、`activity-analysis.ts`（756 行）、`connection-runtime.ts`（987 行）；仅在自然职责边界和真实改动需要时拆分，不以行数强制切割。 |

不建议现在全面重写网站、迁移框架、改换所有状态库、把所有工具抽象为统一插件系统，或为了降低文件数而改写已稳定的业务实现。当前最有价值的工作是让真实已知问题收敛，并让下次修改能够快速找到负责模块、明确影响范围。

## 8. 后续维护时怎么快速定位

| 想修改什么 | 首先阅读 |
| --- | --- |
| 新工具入口、全局主题和背景、沉浸式页面 | [toolbox-client.tsx](../../src/app/toolbox/toolbox-client.tsx)、[共享布局](../../src/layout/index.tsx)、[Frontend Wiki](../modules/frontend.md) |
| 页面访问量及统计范围 | [page-view.tsx](../../src/components/page-view.tsx)、[page-key.ts](../../supabase/functions/_shared/page-key.ts)、[page-view Function](../../supabase/functions/page-view/index.ts)、[migrations](../../supabase/migrations/) |
| 世界时钟地点数据、查询排序与标准时间 | [places.ts](../../src/lib/world-clock/places.ts)、[solar.ts](../../src/lib/world-clock/solar.ts)、[world-clock 页面](../../src/app/world-clock/) |
| 画廊作品、挂法和统一预览 | [list.json](../../src/app/pictures/list.json)、[GalleryWall](../../src/app/pictures/components/gallery-wall.tsx)、[图片弹窗](../../src/components/image-preview-dialog.tsx) |
| ZIP 与客户端编解码 | [Toolbox Wiki](../modules/toolbox.md)、[ZIP 页面](../../src/app/toolbox/zip/)、[zip-runtime.ts](../../src/lib/zip-runtime.ts) |
| 本地文件选择、记忆与保存 | [local-files](../../src/lib/local-files/)、[use-local-files.ts](../../src/hooks/use-local-files.ts)、[Version Control Wiki](../modules/version-control.md) |
| Codex 审计的统计、证据、压缩 | [Codex Session Wiki](../modules/codex-session.md)、[审计库](../../src/lib/codex-session/) |
| 墨栈、LAN、公开中转服务 | [InkStack](../modules/inkstack.md)、[LAN Transfer](../modules/lan-transfer.md)、[Public Transfer](../modules/public-transfer.md) |
| 构建、部署、外部依赖与测试 | [Operations](../modules/operations.md)、[package.json](../../package.json)、[README](../../README.md)、[第三方组件声明](../../THIRD_PARTY_NOTICES.md) |

## 9. 统计口径与复盘记录

- 最近十次变更以 `git log -10`、逐条 `git show`、`git diff 791751d 3b0896b` 和 `--numstat` 为依据；工作区统计使用当前 tracked 文件及非忽略的新增文件。
- 当前已提交代码、正在开发的文件句柄改造、此前发现的问题及推荐方案是四类不同状态。本篇没有把尚未实施的方案描述为现有功能。
- 本篇为只读实现与历史审查形成的维护文档，没有重跑全量测试、构建或外部服务部署。既有测试结果按上一轮交接引用；未提交业务改动保持原状。

后续每次记录新功能时，尽量用「用户行为、实现入口、实际状态/数据边界、影响的共享能力、必要验证」五项信息说明清楚即可。代码和功能发生变化时更新对应模块文档；此篇作为有明确提交区间的阶段性复盘，不取代现有长期项目 Wiki。
