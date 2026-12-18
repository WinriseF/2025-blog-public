<div align="center">

# 2025 Blog · WinriseF

基于 **Next.js 16**、**React 19** 与 **TypeScript** 构建的个人博客、零知识端到端加密笔记工作台、双模加密快传中心与浏览器本地工具箱。

**在线站点：[winrisef.top](https://winrisef.top)**

[English](./README.md) · **简体中文**

[![Next.js](https://img.shields.io/badge/Next.js-16.4-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.3-149ECA?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![pnpm](https://img.shields.io/badge/pnpm-11.7-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](./LICENSE)

</div>

---

## 核心亮点

- **四时辰动态视觉与沉浸体验** — 内置 `dawn / noon / sunset / night` 四套时辰主题与 View Transition 平滑切换、全局点击反馈动效、跨路由悬浮音乐播放器、3D 行星观测站（Orbitalis）、多语言交互式世界时钟、农历节气日历、悬挂式画廊墙与站点更新日志。
- **Git 驱动的博客与阅读体系** — 仓库内 Markdown 与 JSON 驱动内容更新，支持构建期词云生成、Shiki / KaTeX / Mermaid 渲染、阅读进度条、每日热点与英文阅读页面，以及可选的 Supabase 点赞与日统计。
- **InkStack 墨栈 (`/home`)** — 端到端加密私人 Markdown 工作台，基于浏览器端 **Argon2id + AES-GCM** 密码学与独立 PocketBase 后端实现，明文、口令与恢复密钥均不经过 Next.js 或数据库服务端。
- **双模加密快传 (`/t`)** — EdgeOne 公网中转支持发送最多 9 张原图和文字（合计 8 MiB），也可发送单个最大 800 MiB 的文件。局域网 V14 互传使用 WebRTC DataChannel 和 Supabase Realtime，支持断点续传和可选的本地 Agent 加速。
- **本地优先的 13 项客户端工具箱 (`/toolbox`)** — 依托 Web Worker、WebAssembly、WebGPU、Canvas、OPFS 与 File System Access API，核心数据与文件全程在本地浏览器完成处理，不上传服务器。

---

## 功能概览

### 1. 内容阅读与交互页面

| 路由                                                         | 说明                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `/`                                                          | 卡片式主页，支持快速外观/时辰切换、社交入口与音乐控制                                   |
| `/blog`、`/blog/[id]`                                        | 博客文章列表与详情阅读，支持目录、词云（`word-cloud.json`）、代码高亮、Mermaid 与 KaTeX |
| `/news`、`/news/[date]`、`/news/english-reading`             | NewsNow 实时热点代理、每日内容摘要与带音频的英文阅读页                                  |
| `/about`、`/projects`、`/bloggers`、`/share`                 | 仓库维护的关于页、项目展示、友链博客与好物分享                                          |
| `/pictures`、`/changelog`                                    | 艺术画廊墙与按日期归档的站点更新日志                                                    |
| `/world-clock`、`/calendar`、`/music`、`/orbitalis`、`/game` | 3D 世界时钟、农历节气日历、音乐空间、Orbitalis 星球观测站与小游戏                       |

### 2. InkStack 墨栈 (`/home`)

- 浏览器端执行 Argon2id 密钥派生与 AES-GCM 加解密（`src/lib/stack/crypto.ts`），对接外部 `2025-blog-pb` 服务。
- 支持恢复密钥初始化与密钥环轮换、虚拟滚动笔记列表、标签/收藏/回收站管理、冲突检测同步及只读 API Key 管理。

### 3. 加密文件快传 (`/t`)

- 在公网中转页选择**「发送图文」**，可以只发文字、只发图片，也可以一起发送。连续粘贴、拖入或多选图片都能追加原图，最多 9 张。文字、图片和封装信息合计上限为 8 MiB。
- **接收图文**时，使用一个提取码和密码即可接收整条消息。可以复制文字、放大预览、逐张下载原图，或将多张图片打包为 ZIP 下载。
- **公网中转**（`/t`、`/t/[code]`、`/t/status`）在浏览器内按 4 MiB 分片进行 AES-GCM 加解密。单个文件上限为 800 MiB，超过 200 MiB 时使用 OPFS 流式写入。提取码在验证成功并打开时失效。接收完成后浏览器提交回执清理密文，清理失败时由 EdgeOne 定时任务处理。
- **局域网 V14 (`/t/lan/[roomId]`)**：Host/Guest 架构的 WebRTC DataChannel 点对点聊天与传输、Supabase Realtime Presence 与加密信令、持久化分片断点恢复，并支持连接可选本地 Agent。

### 4. 客户端工具箱 (`/toolbox` 与 `/toolbox/agent`)

| 工具                 | 路由                       | 核心能力与运行时技术                                                                                                                                                       |
| -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **快传**             | `/t`                       | 公网加密中转与局域网 V14 WebRTC 点对点互传                                                                                                                                 |
| **媒体压缩**         | `/toolbox/compress`        | 本地图片压缩（JPEGli / WebP / AVIF / JPEG XL / libimagequant + OxiPNG，带 SSIM 质量门控）、视频流式压缩（WebCodecs / Mediabunny）、Office 文档（PPTX/DOCX/XLSX）内嵌图压缩 |
| **压缩包工具**       | `/toolbox/zip`             | 基于 `@zip.js/zip.js` 的本地流式 ZIP 打包、条目预览与目录解压                                                                                                              |
| **Markdown 查看器**  | `/toolbox/markdown`        | 自研 Workspace 包 `@winrisef/markdown-editor`（CodeMirror 6、排版/原文切换光标与滚动保持、分段解析、IndexedDB 多标签草稿恢复）                                             |
| **图片标注**         | `/toolbox/face-mask`       | Canvas 本地标注（箭头、文字、马赛克/模糊、自定义贴纸）与可撤销裁剪                                                                                                         |
| **文本提取 (OCR)**   | `/toolbox/ocr`             | PDF.js 文本层读取 + PP-OCRv6（WebGPU / WASM）分页识别与框选复制                                                                                                            |
| **随机密码**         | `/toolbox/password`        | 基于浏览器安全随机数的字符密码、词表口令与 PIN 生成                                                                                                                        |
| **版本控制器**       | `/toolbox/version-control` | 可通过本地文件夹或 Agent 查看 Git 历史与差异，统一由浏览器导出；支持本地文件编辑、GitHub REST 浏览与 Agent SVN 查看                                                               |
| **Codex 对话解析器** | `/toolbox/codex-session`   | Worker 内用 Rust/WASM 离线解析 JSONL、Gzip 和 Zstandard、可搜索的对话与工具执行轨迹、API 等价 Token 成本估算、可验证的归档精简、原件 Gzip 与对话 Markdown 导出                                                                            |
| **数据库查看器**     | `/toolbox/database`        | `@sqlite.org/sqlite-wasm`（通过 `File.slice()` 分片缓存支持最高 20 GB 本地 SQLite 文件）与 MySQL/PostgreSQL `.sql` 导出文件本地导入查询                                    |
| **汇率换算**         | `/toolbox/currency`        | 每日参考汇率本地 `localStorage` 缓存与即时换算                                                                                                                             |
| **屏幕尺子**         | `/toolbox/ruler`           | 支持实物或手机型号校准、毫米刻度与双点测量                                                                                                                                 |
| **量角器**           | `/toolbox/protractor`      | `0.1°` 步进精度、屏幕镜像取景、相机取景与桌面悬浮 Document PiP 模式                                                                                                        |
| **Agent 能力中心**   | `/toolbox/agent`           | 便携本地 Agent 协议检测与能力状态中心（用于局域网与版本控制增强）                                                                                                          |

---

## 架构与服务边界

所有重计算（媒体编解码、压缩包流式读写、SQLite/SQL 导入、OCR、Diff 渲染、会话解析与客户端加密）均在浏览器本地完成，外部服务保持清晰边界：

```text
Browser (Next.js App Router + Web Workers + WASM / WebGPU / OPFS / WebRTC)
  ├── 仓库静态内容       ──▶ public/blogs/, src/config/*.json, src/app/*/list.json
  ├── 静态资源与图床     ──▶ NEXT_PUBLIC_ASSET_ORIGIN (对应独立仓库 2025-blog-img)
  ├── 热点代理与服务端   ──▶ src/app/api/newsnow/focus/route.ts 与 Server Components
  ├── Supabase           ──▶ 文章点赞、日访问量统计 (page_views_daily)、LAN Realtime 信令
  ├── EdgeOne Functions  ──▶ 公网加密快传 API (edge-functions/) 与每日定时清理 (cloud-functions/)
  └── PocketBase         ──▶ InkStack 用户认证与密文存储 (2025-blog-pb)
```

---

## 技术栈

- **核心框架**：Next.js `16.4.6`（App Router + Turbopack + React Compiler）
- **前端与语言**：React `19.3.1`、TypeScript `5.9.3`、Tailwind CSS `4`、Motion、Lucide Icons
- **Workspace 与补丁**：`pnpm@11.7.0` Workspace（`packages/markdown-editor`）及 CodeMirror 6 稳定性补丁（`patches/`）
- **测试与规范**：Vitest `4.1.12`（单元与契约测试）、浏览器回归脚本、Prettier + `prettier-plugin-tailwindcss`

---

## 本地开发

### 环境要求

- **Node.js 24**
- **pnpm 11.7.0**（建议通过 `corepack enable` 启用）

### 安装与启动

```bash
pnpm install
pnpm dev
```

开发服务器默认运行在 **[http://localhost:2025](http://localhost:2025)**（`predev` 会自动生成 `public/blogs/word-cloud.json`）。

### 常用命令

| 命令                 | 说明                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm dev`           | 生成词云并在 `2025` 端口启动 Next.js Turbopack 开发服务                                            |
| `pnpm build`         | 生成词云并执行生产构建（`next.config.ts` 开启严格类型检查，TS 错误会阻断构建）                     |
| `pnpm start`         | 在 `2025` 端口启动已构建的 Next.js 服务                                                            |
| `pnpm test`          | 运行 Vitest 单元与契约测试（`tests/**/*.test.*`）                                                  |
| `pnpm test:coverage` | 运行测试并输出 V8 覆盖率报告                                                                       |
| `pnpm format`        | 使用 Prettier 格式化源码、测试与配置文件                                                           |
| `pnpm svg`           | 重新生成 `/svgs` 图标索引（`scripts/gen-svgs-index.js`）                                           |

所有测试、浏览器回归脚本、Mock 和测试夹具都按模块放在根目录的 `tests/<模块>/` 下，工作区子包的测试也遵循此约定。可运行 `node tests/lan-transfer/check-native-file-fixture.mjs` 与同级目录的 `2025-blog-tools` 仓库核对协议夹具。

---

## 环境变量说明

博客主体页面与所有纯本地客户端工具均可**零配置直接运行**；按需启用外部服务时可配置以下环境变量：

| 变量名                                 | 所属功能                                  | 默认值 / 说明                                                                                       |
| -------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_ASSET_ORIGIN`             | 图片与静态资源 CDN 源站                   | 默认 `https://img.winrisef.top`                                                                     |
| `NEXT_PUBLIC_LIKE_ENDPOINT`            | 文章点赞接口（`supabase/functions/like`） | 未配置时默认关闭                                                                                    |
| `NEXT_PUBLIC_TRANSFER_API_BASE`        | EdgeOne 公网加密快传（`/t`）接口地址      | 未配置时关闭公网中转                                                                                |
| `NEXT_PUBLIC_SUPABASE_URL`             | 局域网 V14 Realtime 信令地址              | 仅启用局域网信令时需要                                                                              |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 局域网 V14 Realtime 客户端密钥            | 也兼容读取 `NEXT_PUBLIC_SUPABASE_ANON_KEY`                                                          |
| `NEXT_PUBLIC_POCKETBASE_URL`           | InkStack 墨栈（`/home`）后端地址          | 默认 `https://pb.winrisef.top`                                                                      |
| `NEWSNOW_BASE_URL`                     | NewsNow 实时热点上游地址                  | 默认 `https://newsnow.busiyi.world`                                                                 |
| `NEWS_BILI_BASE_URL`                   | 每日摘要数据源地址                        | 默认 `https://img.winrisef.top/news/bili`（兼容 `NEXT_PUBLIC_NEWS_BILI_BASE_URL`）                  |
| `ENGLISH_READING_BASE_URL`             | 英文阅读文章与音频源地址                  | 默认 `https://img.winrisef.top/news/english-reading`（兼容 `NEXT_PUBLIC_ENGLISH_READING_BASE_URL`） |

---

## 目录结构与内容维护

```text
.
├── src/
│   ├── app/              # App Router 页面路由、工具箱子页与 API Route Handlers
│   ├── components/       # 共享 React UI 组件
│   ├── config/           # site-content.json、card-styles.json、codex-api-pricing.json
│   ├── hooks/            # 浏览器端共享 Hooks
│   ├── layout/           # 全局壳层、背景氛围、点击特效与提示组件
│   └── lib/              # 渲染器、Workers、密码学、数据库、媒体压缩、VCS 与快传核心逻辑
├── packages/
│   └── markdown-editor/  # Workspace 包 (@winrisef/markdown-editor)
├── patches/              # @codemirror/* 固定补丁（分段解析与大文档滚动稳定性）
├── public/blogs/         # 文章 Markdown、元数据、文章索引与自动生成的 word-cloud.json
├── supabase/             # 点赞、日浏览量统计 Edge Functions 与数据库迁移脚本
├── edge-functions/       # EdgeOne 公网加密中转接口
├── cloud-functions/      # EdgeOne Node.js 定时清理函数
├── scripts/              # 词云生成、SVG 索引与容器化辅助脚本
├── tests/                # Vitest 套件、浏览器回归脚本与测试夹具
└── .project-wiki/        # 按模块拆分的技术维护知识库
```

### 内容维护说明

站点内容仅通过修改仓库文件并提交代码维护，不提供网页端编辑、保存或删除入口：

- **站点配置**：`src/config/site-content.json`（首页欢迎卡片显示名取自 `meta.title`）、`src/config/card-styles.json`
- **列表与页面内容**：`public/about.md`、`src/app/about/list.json`、`src/app/projects/list.json`、`src/app/bloggers/list.json`、`src/app/share/list.json`、`src/app/pictures/list.json`
- **博客文章**：`public/blogs/index.json` 及各文章目录下的 `config.json` 与 `index.md`（`public/blogs/word-cloud.json` 为构建/启动时生成文件）
- **图片资源约定**：源图片统一维护在独立仓库 `2025-blog-img`，不直接向本仓库 `public/` 新增图片
- **访问统计**：正式站点（`siteSwitcher.sites`）按北京时间将页面浏览量累计到 Supabase `page_views_daily` 表，无 Cookie 与访客标识；取件页（`/t/[code]`）与局域网房间（`/t/lan/[roomId]`）仅记录脱敏路由模板
- **内容状态**：站点内容持续替换中，个别列表页面为空属于正常状态

---

## 部署

- **Netlify（当前仓库默认配置）**：见 [netlify.toml](./netlify.toml)，使用 `@netlify/plugin-nextjs`、**Node 24**、`pnpm run build` 与 `pnpm_config_shamefully_hoist = "true"`。
- **EdgeOne（公网快传与定时清理）**：见 [edgeone.json](./edgeone.json)，配合 [edge-functions/api/transfer/](./edge-functions/api/transfer/) 与 Node.js 定时函数 [cloud-functions/api/transfer-cleanup.js](./cloud-functions/api/transfer-cleanup.js) 于每日 `02:00 Asia/Shanghai` 自动清理过期分片。
- **Vercel（可选）**：若单独部署到 Vercel，需配置环境变量 `ENABLE_EXPERIMENTAL_COREPACK=1` 以启用对应版本的 pnpm。

---

## 文档与合规说明

- [ARCHITECTURE.md](./ARCHITECTURE.md) — 精简架构入口与全局开发约束
- [.project-wiki/INDEX.md](./.project-wiki/INDEX.md) — 按模块拆分的项目知识库（含 9 份模块文档与审查记录）
- [AGENTS.md](./AGENTS.md) — Next.js 16 开发规范提示
- [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) — 运行时 CDN 组件、SQLite WASM、世界城市数据及上游开源协议说明（包含 `libimagequant` 的 GPL-3.0-or-later / 商业许可提示）

---

## 开源协议

本仓库代码基于 [MIT License](./LICENSE) 开源。对外重新分发或部署生产环境前，请同步查阅 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 中的第三方运行时依赖与独立协议要求。
