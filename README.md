<div align="center">

# 2025 Blog · WinriseF

A personal digital garden, zero-knowledge encrypted workspace, encrypted file transfer hub, and browser-first 13-tool utility workbench built with **Next.js 16**, **React 19**, and **TypeScript**.

**Live Site: [winrisef.top](https://winrisef.top)**

**English** · [简体中文](./README.zh-CN.md)

[![Next.js](https://img.shields.io/badge/Next.js-16.4-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.3-149ECA?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![pnpm](https://img.shields.io/badge/pnpm-11.7-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](./LICENSE)

</div>

---

## Highlights

- **Time-of-Day Dynamic Aesthetic** — Four built-in visual atmospheres (`dawn`, `noon`, `sunset`, `night`) with smooth View Transitions, custom click effects, persistent cross-route music playback, a 3D Orbitalis observatory, an interactive World Clock, a Chinese lunar & solar-term calendar, an exhibition picture wall, and a repository-backed changelog.
- **Git-Driven Blog & Reading** — Markdown articles, auto-generated word cloud, Shiki/KaTeX/Mermaid rendering, reading progress, daily news digests & English reading pages, and optional Supabase likes/page-view analytics.
- **InkStack (`/home`)** — End-to-end encrypted private Markdown workspace powered by browser-side **Argon2id + AES-GCM** cryptography and an external PocketBase backend; plaintext, passphrases, and recovery keys never leave the browser.
- **Dual-Mode Encrypted Transfer (`/t`)** — Send text and up to nine original images together (8 MiB total) or a single file up to 800 MiB through the EdgeOne public relay. LAN V14 uses WebRTC DataChannel and Supabase Realtime, with resumable transfers and optional native Agent acceleration.
- **Local-First Browser Toolbox (`/toolbox`)** — 13 client-side utilities powered by Web Workers, WebAssembly, WebGPU, Canvas, OPFS, and the File System Access API so files and secrets stay on your device.

---

## Feature Overview

### 1. Content, Reading & Interactive Pages

| Route                                                        | Description                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `/`                                                          | Card-based homepage with configurable layout, quick controls, time theme & music widget           |
| `/blog`, `/blog/[id]`                                        | Markdown articles, TOC, word cloud (`word-cloud.json`), code highlighting, Mermaid & KaTeX        |
| `/news`, `/news/[date]`, `/news/english-reading`             | Live NewsNow trends proxy, daily video/news digests, and bilingual/audio English reading          |
| `/about`, `/projects`, `/bloggers`, `/share`                 | Repository-maintained profile, projects, blogroll, and curated shares                             |
| `/pictures`, `/changelog`                                    | Hanging exhibition gallery wall and interactive site changelog timeline                           |
| `/world-clock`, `/calendar`, `/music`, `/orbitalis`, `/game` | Multilingual Earth clock, lunar/solar-term calendar, music player, 3D Orbitalis scene & mini-game |

### 2. InkStack (`/home`)

- Browser-side Argon2id key derivation & AES-GCM encryption (`src/lib/stack/crypto.ts`) backed by `2025-blog-pb`.
- Recovery-key onboarding, keyring replacement, virtualized note list, search/tags/favorites/trash, conflict-safe sync, and read-only API key management.

### 3. Encrypted File Transfer (`/t`)

- **Send a message** by choosing “发送图文” on the public relay page. Send text, images, or both. Paste, drop, or select up to nine images, including in separate batches. The 8 MiB limit covers UTF-8 text, original image bytes, and the message header.
- **Receive a message** with one code and password. Copy the text, preview images, save individual originals, or download multiple images together as a ZIP.
- **Public relay** (`/t`, `/t/[code]`, `/t/status`) uses browser-side AES-GCM encryption in 4 MiB chunks with up to four chunks in flight. Files can be up to 800 MiB. Files over 200 MiB stream to OPFS. A successful open consumes the code. After receiving the complete payload, the browser submits a receipt to delete the ciphertext. EdgeOne schedules cleanup for any remaining chunks.
- **LAN V14 (`/t/lan/[roomId]`)**: Host/Guest WebRTC DataChannel transport, Supabase Realtime Presence & encrypted signaling, persistent receiver range recovery, plus optional native Agent transfer.

### 4. Client-Side Toolbox (`/toolbox` & `/toolbox/agent`)

| Tool                          | Route                      | Core Capabilities & Runtime Tech                                                                                                                                   |
| ----------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Express Transfer**          | `/t`                       | Public encrypted relay & WebRTC LAN V14 chat/file transfer                                                                                                         |
| **Media Compression**         | `/toolbox/compress`        | Local Image (JPEGli, WebP, AVIF, JPEG XL, libimagequant + OxiPNG + SSIM gate), Video (WebCodecs / Mediabunny streaming), Office (PPTX/DOCX/XLSX image compression) |
| **ZIP Packer & Extractor**    | `/toolbox/zip`             | Streaming local ZIP creation, preview & directory extraction via `@zip.js/zip.js`                                                                                  |
| **Markdown Editor**           | `/toolbox/markdown`        | Workspace `@winrisef/markdown-editor` (CodeMirror 6, formatted/raw toggle preserving cursor & scroll, segmented parsing, IndexedDB multi-tab draft recovery)       |
| **Image Annotation**          | `/toolbox/face-mask`       | Canvas annotations (arrows, text, mosaic/blur, custom stickers) and undoable cropping                                                                              |
| **Text Extraction (OCR)**     | `/toolbox/ocr`             | Sequential PDF.js text-layer + PP-OCRv6 (WebGPU / WASM) extraction with selectable overlays                                                                        |
| **Password Generator**        | `/toolbox/password`        | Browser CSPRNG character, Diceware-style passphrase, and PIN generation                                                                                            |
| **Version Control Workbench** | `/toolbox/version-control` | Local Git history and diff via folder access or Agent, browser-side Git export, GitHub REST browsing, and SVN review via Agent                                           |
| **Codex Session Audit**       | `/toolbox/codex-session`   | Local Rust/WASM analysis (JSONL, Gzip, Zstandard), cached folder re-imports, live updates, cross-session search, paged conversations, model and daily API cost estimates, verified archive export                                           |
| **Database Viewer**           | `/toolbox/database`        | Local SQLite (`@sqlite.org/sqlite-wasm` up to 20 GB via range-cached `File.slice()` VFS) + local MySQL/PostgreSQL `.sql` dump import & read-only SQL workbench     |
| **Currency Converter**        | `/toolbox/currency`        | Daily USD reference exchange rates cached locally in `localStorage`                                                                                                |
| **Screen Ruler**              | `/toolbox/ruler`           | Calibrated by physical reference or device model, millimeter scale, dual-point measurement                                                                         |
| **Protractor**                | `/toolbox/protractor`      | `0.1°` precision stepping, screen mirroring, camera viewfinder & floating Document PiP mode                                                                        |
| **Agent Center**              | `/toolbox/agent`           | Portable native Agent discovery & protocol setup for LAN and version control                                                                                       |

---

## Architecture & Service Boundaries

All heavy media, archive, database, OCR, diff, and encryption workloads run inside the browser. External services are cleanly isolated:

```text
Browser (Next.js App Router + Web Workers + WASM / WebGPU / OPFS / WebRTC)
  ├── Local Content      ──▶ public/blogs/, src/config/*.json, src/app/*/list.json
  ├── Asset CDN          ──▶ NEXT_PUBLIC_ASSET_ORIGIN (sibling 2025-blog-img repo)
  ├── News Proxy         ──▶ src/app/api/newsnow/focus/route.ts & Server Components
  ├── Supabase           ──▶ Likes, daily page_views_daily analytics, LAN Realtime signaling
  ├── EdgeOne Functions  ──▶ Public encrypted relay API (edge-functions/) & daily cleanup (cloud-functions/)
  └── PocketBase         ──▶ InkStack auth & ciphertext storage (2025-blog-pb)
```

---

## Tech Stack

- **Framework**: Next.js `16.4.6` (App Router + Turbopack + React Compiler)
- **UI & Language**: React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4`, Motion, Lucide Icons
- **Workspace & Patches**: `pnpm@11.7.0` workspace (`packages/markdown-editor`) with pinned CodeMirror 6 patches (`patches/`)
- **Testing & Quality**: Vitest `4.1.12` (unit & contract suites), browser regression scripts, Prettier + `prettier-plugin-tailwindcss`

---

## Quick Start

### Prerequisites

- **Node.js 24**
- **pnpm 11.7.0** (`corepack enable` recommended)

### Install & Run

```bash
pnpm install
pnpm dev
```

The development server starts on **[http://localhost:2025](http://localhost:2025)** (`predev` automatically generates `public/blogs/word-cloud.json`).

### Scripts

| Command              | Purpose                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm dev`           | Generate word cloud and start Next.js dev server with Turbopack on port `2025`                              |
| `pnpm build`         | Generate word cloud and run production build (TypeScript errors fail the build)                             |
| `pnpm start`         | Start the built Next.js server on port `2025`                                                               |
| `pnpm test`          | Run Vitest unit & contract test suites (`tests/**/*.test.*`)                                                |
| `pnpm test:coverage` | Run Vitest with V8 coverage output                                                                          |
| `pnpm format`        | Format source, tests, and config files with Prettier                                                        |
| `pnpm svg`           | Regenerate the `/svgs` icon index (`scripts/gen-svgs-index.js`)                                             |

Keep all tests, browser regression scripts, mocks, and fixtures under the root `tests/<module>/` directory, including tests for workspace packages. Run `node tests/lan-transfer/check-native-file-fixture.mjs` to compare the protocol fixture with the adjacent `2025-blog-tools` checkout.

---

## Environment Variables

Core blog pages and all local-first toolbox features work out of the box with zero configuration. Optional integrations use the following environment variables:

| Variable                               | Feature                                                | Default / Notes                                                                                               |
| -------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_ASSET_ORIGIN`             | Image & static media CDN origin                        | Defaults to `https://img.winrisef.top`                                                                        |
| `NEXT_PUBLIC_LIKE_ENDPOINT`            | Article likes (`supabase/functions/like`)              | Disabled when unset                                                                                           |
| `NEXT_PUBLIC_TRANSFER_API_BASE`        | EdgeOne public encrypted relay (`/t`)                  | Disabled when unset                                                                                           |
| `NEXT_PUBLIC_SUPABASE_URL`             | LAN V14 Realtime signaling                             | Required only for LAN transfer signaling                                                                      |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | LAN V14 Realtime signaling (`anon` fallback supported) | Also accepts `NEXT_PUBLIC_SUPABASE_ANON_KEY`                                                                  |
| `NEXT_PUBLIC_POCKETBASE_URL`           | InkStack (`/home`) PocketBase backend                  | Defaults to `https://pb.winrisef.top`                                                                         |
| `NEWSNOW_BASE_URL`                     | Live NewsNow focus API upstream                        | Defaults to `https://newsnow.busiyi.world`                                                                    |
| `NEWS_BILI_BASE_URL`                   | Daily Bilibili/news digest source                      | Defaults to `https://img.winrisef.top/news/bili` (`NEXT_PUBLIC_NEWS_BILI_BASE_URL` fallback)                  |
| `ENGLISH_READING_BASE_URL`             | English reading articles & audio source                | Defaults to `https://img.winrisef.top/news/english-reading` (`NEXT_PUBLIC_ENGLISH_READING_BASE_URL` fallback) |

---

## Repository Structure & Content Maintenance

```text
.
├── src/
│   ├── app/              # App Router pages, toolbox routes, and API route handlers
│   ├── components/       # Shared React UI components
│   ├── config/           # site-content.json, card-styles.json, codex-api-pricing.json
│   ├── hooks/            # Shared browser hooks
│   ├── layout/           # Global layout shell, backgrounds, click effects, toaster
│   └── lib/              # Renderers, Web Workers, crypto, DB, compression, VCS & transfer engines
├── packages/
│   └── markdown-editor/  # Workspace package (@winrisef/markdown-editor)
├── patches/              # Pinned @codemirror/* patches for segmented parsing & scroll stability
├── public/blogs/         # Article Markdown, metadata, blog index, generated word-cloud.json
├── supabase/             # Likes & daily page-view Edge Functions and SQL migrations
├── edge-functions/       # EdgeOne encrypted relay APIs
├── cloud-functions/      # EdgeOne Node.js scheduled relay cleanup worker
├── scripts/              # Word cloud, SVG index, and Docker/Stack task helpers
├── tests/                # Vitest suites, browser regressions, and fixtures
└── .project-wiki/        # Module-oriented maintenance documentation
```

### Content Management Notes

Site content is maintained strictly via repository files and Git commits (no web-based CMS/editor endpoints):

- **Main config**: `src/config/site-content.json` (`meta.title` sets the homepage greeting card display name), `src/config/card-styles.json`
- **Page data**: `public/about.md`, `src/app/about/list.json`, `src/app/projects/list.json`, `src/app/bloggers/list.json`, `src/app/share/list.json`, `src/app/pictures/list.json`
- **Articles**: `public/blogs/index.json` and per-article `config.json` / `index.md` (`public/blogs/word-cloud.json` is auto-generated)
- **Images**: Source image assets are kept in the sibling `2025-blog-img` repository rather than adding new images directly under `public/`.
- **Analytics**: Production origins listed in `siteContent.siteSwitcher.sites` accumulate daily view counts in Supabase `page_views_daily` (Beijing calendar day, cookie-free and identifier-free; `/t/[code]` and `/t/lan/[roomId]` normalize to route templates).
- **Content transition**: Empty list pages may appear while site content is being updated.

---

## Deployment

- **Netlify (Primary Checked-In Config)**: Configured in [netlify.toml](./netlify.toml) using `@netlify/plugin-nextjs`, **Node 24**, `pnpm run build`, and `pnpm_config_shamefully_hoist = "true"`.
- **EdgeOne Relay & Scheduled Cleanup**: Configured in [edgeone.json](./edgeone.json), pairing [edge-functions/api/transfer/](./edge-functions/api/transfer/) with the Node.js cleanup worker [cloud-functions/api/transfer-cleanup.js](./cloud-functions/api/transfer-cleanup.js) running daily at `02:00 Asia/Shanghai`.
- **Vercel (Optional)**: Set `ENABLE_EXPERIMENTAL_COREPACK=1` when deploying standalone to Vercel so `pnpm@11.7.0` is activated via Corepack.

---

## Documentation & Notices

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Short cross-module architecture entrypoint and operating constraints
- [.project-wiki/INDEX.md](./.project-wiki/INDEX.md) — Module-by-module maintenance wiki (9 modules + reviews)
- [AGENTS.md](./AGENTS.md) — Next.js 16 agent rules
- [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) — Pinned runtime CDN modules, SQLite WASM, World Cities data, and upstream licenses (including `libimagequant` GPL-3.0-or-later / commercial license requirements)

---

## License

Code in this repository is licensed under the [MIT License](./LICENSE). Please review [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for third-party runtime dependencies and separate upstream license terms before production redistribution.
