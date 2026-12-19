# 桌面端工具，正在从 Tauri 转向 GPUI

前两年我也挺看好 Tauri。Rust 后端，打包体积从 Electron 的一百多兆直接压到十几兆，做工具软件发出去，用户下载确实没负担。

但真拿它做过跨平台项目，大概率就会遇到一些问题。

## 一、Tauri 的实际问题，和 Electron 为什么还在

Tauri 最大的硬伤是依赖系统自带的 WebView：Windows 是 WebView2，macOS 是 WKWebView，Linux 是 WebKitGTK，三端底层压根不是一个东西。在 Windows 上调好的界面，切到 Mac 上滚动条、毛玻璃、字体渲染可能全变了，很多样式得返工。更烦人的是系统一更新，界面又出现一些问题，还需要重新修复。

实际跑起来也没宣传的那么快。简单表单还行，一旦涉及高频交互或重渲染，JS 和 Rust 跨桥通信的开销、加上非 Chromium 内核本身的渲染短板，卡顿和内存暴涨很常见。

开源录屏工具 [Cap](https://github.com/CapSoftware/Cap)（**26.8k Stars**）之前就是 Tauri 写的，2026 年 8 月团队把桌面端推倒换成了 GPUI。同一台 Mac 回放同一段工程的对比非常直接：

| 架构版本 | CPU 占用 | 内存占用 |
| :--- | :---: | :---: |
| Tauri | 76.6% | 3724 MiB |
| Electron | 53.2% | 1035 MiB |
| **GPUI** | **17.5%** | **440 MiB** |

回头看被骂了十年的 Electron（**124k Stars**），QQ、VS Code、Cursor 这些大软件依然离不开它，道理很简单：把固定版本的 Chromium 打包进去确实吃内存，但至少保证了三端表现完全一致，大厂不用天天花人力修跨端兼容。

## 二、看 Star 和真实迁移：GPUI 正在起势

[GPUI](https://github.com/zed-industries/gpui) 是 Zed 团队用 Rust 写的 GPU 自绘框架，彻底去掉了浏览器，三端跑同一套布局和渲染代码，样式写法又接近 Tailwind。既保住了跨端一致，性能和内存也把 WebView 甩开一截。

看几个 GitHub 上的实在数据，就能感觉到这波生态起得有多快：

| 仓库 | 定位 | GitHub Stars | 趋势说明 |
| :--- | :--- | :---: | :--- |
| [zed-industries/gpui](https://github.com/zed-industries/gpui) | GPUI 独立框架仓库 | **7.8k** | 2026 年 12 月 9 日刚从 Zed 拆出独立建仓，不到十天涨到 7.8k |
| [longbridge/gpui-kit](https://github.com/longbridge/gpui-kit) | GPUI 组件生态（原 `gpui-component`） | **22k** | 社区最核心的 GPUI 组件库，补齐了大量常用桌面控件 |
| [zed-industries/zed](https://github.com/zed-industries/zed) | Zed 编辑器（GPUI 标杆应用） | **97.2k** | 2026 年 6 月约 85k，半年净增 1.2 万+ |
| [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | Tauri 框架（对照） | **114k** | 2019 年起积累的存量基盘大，仍活跃但增速趋平 |

比框架 Star 更说明问题的，是一批原本用 Tauri（或计划走 WebView）的开源工具已经陆续切到了 GPUI：

| 项目 | 类型 | GitHub Stars | 迁移 / 实测变化 |
| :--- | :--- | :---: | :--- |
| [Cap](https://github.com/CapSoftware/Cap) | 录屏工具 | **26.8k** | Tauri 迁 GPUI，同场景 CPU 降 77%、内存降 88% |
| [OxideTerm](https://github.com/AnalyseDeCircuit/oxideterm) | SSH 终端客户端 | **1.5k** | 弃用 Tauri/WebView，空载内存 Windows 约 24 MB、macOS 约 81 MB |
| [Nomo](https://github.com/nomo-md/nomo) | Markdown 编辑器 | **561** | v0.7 起彻底移除 WebView，纯 Rust + GPUI 重写渲染引擎 |
| [Muxflow](https://github.com/gal064/muxflow) | 终端工具 | **130** | Tauri + React 迁 GPUI，空载内存 417 MB → 98 MB，冷启动 832 ms → 230 ms |
| [Enquadre](https://github.com/Microck/enquadre) | 三端截图工具 | 新兴项目 | 原生托盘 + 按需拉起 GPUI 编辑器，Windows 待机内存压到 ~1.4 MiB |

## 三、不止桌面端，工具链也在逃离 Node.js

把视野稍微放大，命令行和基础工具也在走同一条路——去掉臃肿的 JS/Node 运行时，换成编译型原生单文件：

- **[OpenAI Codex CLI](https://github.com/openai/codex)**（**139k Stars**）：直接推倒早期的 TypeScript + Node.js 版本，用纯 Rust 重写。
- **GitHub Copilot 核心运行时**：2026 年 9 月公布用 AI Agent 把原有 TypeScript 运行时迁成了 83 万行生产级 Rust，干掉了每个客户端约 100 MB 的 Node/V8 内存开销。
- **Google Antigravity CLI（`agy`）**：放弃了前代 Gemini CLI 的 npm/Node.js 路线，改用 Go 编译单文件。
- **[Sculta](https://github.com/wrong-nebula/sculta)**（原 Forma，**32.4k Stars**）：2026 年 12 月初发布，仅用两周左右就冲破 3 万 Star，用 1.2 MB 纯 Rust 写了个无头 3D 建模引擎，让 AI Agent 建模不用再去背近 1 GB 的完整 Blender。

## 四、为什么偏偏是现在？

以前大家不这么干，主要是 Rust 门槛太高。虽然它没有 GC、靠所有权管内存，性能和资源占用确实好，但手写一整套跨端原生 UI 的人工成本太贵，只能先用 Web 技术栈凑合。

**Rust**严苛的难度差点要了我的命。

现在有 AI 帮忙写代码，语言壁垒被打破了。Rust 严苛的编译器反倒成了好事，能帮 AI 在编译期就把一堆内存和并发上的低级 Bug 拦下来。

有人吐槽 Rust 编译慢，拖慢开发节奏。这其实不算什么大问题——用户又不会在自己电脑上编译代码。用户真正在意的是软件点开快不快、占多少内存、跨平台的一致性这些。

当然，拿 AI 加 Rust 去全量重写 Blender 这种沉淀了几十年的大软件有人在做，但是也是处于小规模。老代码里全是踩过无数坑、修过无数 Bug 攒出来的逻辑，没经过长期真实场景验证直接重写，只会把旧雷重踩一遍。**Sculta** 能跑通，也是因为它只切了“无头建模”那一小块。

但边界清晰的工具类软件不一样。既然写纯 Rust UI 的门槛已经降下来了，从 Tauri 转向 GPUI 是顺理成章的事，确实没必要再为了开发省事，当然目前看来开发一样省事、都是**ALL IN AI**，用户会用脚投票选择性能更好、存储占用更低、内存占用更少的。