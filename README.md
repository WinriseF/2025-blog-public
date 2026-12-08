# 2025 Blog

WinriseF 的个人站点仓库。

简要架构和维护入口见 [ARCHITECTURE.md](./ARCHITECTURE.md)；按主题拆分的项目知识库见 [`.project-wiki/INDEX.md`](./.project-wiki/INDEX.md)。

## Stack

- Next.js 16 (App Router + Turbopack + React Compiler)
- React 19
- TypeScript 5.9
- Tailwind CSS 4
- pnpm 11 Workspace (`packages/markdown-editor`)

## Run

项目当前使用：

```json
"packageManager": "pnpm@11.7.0"
```

## Deployment

当前提交的部署配置是 [netlify.toml](./netlify.toml)，使用 Netlify Next plugin、Node 24 和 `pnpm run build`。

如果单独部署到 Vercel，需要启用：

```txt
ENABLE_EXPERIMENTAL_COREPACK=1
```

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md)：短架构入口和维护导航。
- [`.project-wiki/INDEX.md`](./.project-wiki/INDEX.md)：项目文档路由入口。
- [`.project-wiki/modules/`](./.project-wiki/modules/)：九个按实现边界拆分的维护模块文档。
- [`.project-wiki/reviews/`](./.project-wiki/reviews/)：阶段性功能复盘与质量审查记录。
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)：运行时 CDN 组件、固定版本及许可证说明。

## Content

站点内容只通过修改仓库文件并提交代码维护，不再提供网页端编辑、保存或删除入口。

主要内容文件：

- `src/config/site-content.json`
- `src/app/about/list.json`
- `src/app/projects/list.json`
- `src/app/bloggers/list.json`
- `src/app/share/list.json`
- `src/app/pictures/list.json`
- `public/blogs/index.json`

## Notes

- 首页欢迎卡片显示名来自 `site-content.json` 的 `meta.title`
- 点赞功能默认关闭；如需启用，配置 `NEXT_PUBLIC_LIKE_ENDPOINT`
- 正式站点（`siteSwitcher.sites`）按北京时间将页面浏览量累计到 Supabase 的 `page_views_daily` 表。刷新和再次进入均计数；取件和房间链接只保存路由模板。运营查询可按 `day`、`page_key` 汇总 `views`。
- 消息中转站只调用 EdgeOne Edge Functions；如需启用，配置 `NEXT_PUBLIC_TRANSFER_API_BASE`
- 站点内容替换中，空列表页面属于正常状态
