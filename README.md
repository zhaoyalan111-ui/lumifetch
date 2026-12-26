<div align="center">
  <img src="build/icon.png" alt="LumiFetch 拾光" width="88" height="88" />
  <h1>LumiFetch 拾光</h1>
  <p><strong>免费开源 Windows 多平台视频下载器（B站 / 抖音 / 小红书 / YouTube）· 本地 FFmpeg 分镜拆解 · 高品质音乐无损检测与剪辑工作台</strong></p>
  <p><em>Apple / Linear-inspired, privacy-first local video downloader, FFmpeg storyboard studio &amp; lossless music asset manager for Windows</em></p>
  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square" alt="Windows x64" />
    <img src="https://img.shields.io/badge/Electron-35-47848F?style=flat-square" alt="Electron 35" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Engine-yt--dlp%20%2B%20FFmpeg-F2A227?style=flat-square" alt="yt-dlp + FFmpeg" />
    <img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT License" />
  </p>
  <p>
    <a href="https://github.com/zhaoyalan111-ui/lumifetch/releases/latest">下载最新版安装包 / 便携版 EXE</a> ·
    <a href="docs/使用说明.md">中文使用说明</a> ·
    <a href="docs/平台支持与测试报告.md">实测报告</a> ·
    <a href="docs/维护与限制说明.md">维护与合规说明</a>
  </p>
</div>

---

## 简介

**LumiFetch 拾光** 是一款面向个人学习、AI 视频分析、分镜拆解、创作参考与后期剪辑打造的 Windows 桌面端媒体资产软件。核心下载、媒体检测、音视频处理与 FFT 频谱分析 **100% 本地运行**，内置 `yt-dlp`、`FFmpeg` 与 `FFprobe`，日常使用 **零云端上传、零遥测、零 AI Token 消耗、不依赖付费 API**。

### 界面预览

| 首页极简解析（深色 Obsidian） | 高品质音乐工作台（深色 Obsidian） |
| :---: | :---: |
| ![首页深色模式](docs/screenshots/home-dark.png) | ![音乐素材库深色模式](docs/screenshots/music-dark.png) |

| 高品质音乐工作台（浅色 Alabaster） | 本地视频工具箱 |
| :---: | :---: |
| ![音乐素材库浅色模式](docs/screenshots/music-light.png) | ![视频工具箱](docs/screenshots/toolbox-dark.png) |

---

## 核心特性

### 1. 多平台视频解析与队列下载
- **智能链接提取**：直接粘贴网页链接、短链（`b23.tv` / `v.douyin.com` / `xhslink.com` 等）、裸 `BV` 号或整段手机 App 分享文案自动提取去重。
- **模块化多引擎**：针对 **哔哩哔哩（B站）**、**抖音（本地 `iesdouyin` 分享流 + `yt-dlp` 双策略）**、**快手**、**X (Twitter) 视频与 GIF 动图**、**MP4 / GIF 直链（HTTP Range 断点续传）** 及小红书、YouTube、TikTok、Instagram、Vimeo、微博等采用对应最优本地引擎；代理留空时自动跟随 Windows 系统代理。
- **原画 / 剪辑兼容 / GIF 三模式**：自动无损合并分离的音视频流输出 MP4；开启 **剪辑兼容模式** 优先选取或转换为 `H.264 (yuv420p) + AAC`，无缝导入 Premiere Pro / DaVinci Resolve / 剪映；选择 **保存为 GIF** 支持 `.gif` 直链无损直存或通过本地 FFmpeg 2-pass 调色板将推特动图与短视频转为高质量循环 `.gif`，素材库支持原生动图预览与筛选。
- **完整任务控制**：并发队列、暂停（保留断点缓存）/继续/取消（自动清理临时碎片）、失败自动重试、重复下载拦截、封面与可用字幕保存。

### 2. 本地视频工具箱与 AI 分析素材包
- **零费用离线 FFmpeg 工具集**：媒体流参数检测（FFprobe）、无损极速裁剪 & 帧精确截取、格式转换（MP4 / MOV / MKV / WebM / GIF）、CRF 智能压缩、音频提取（MP3 / WAV / FLAC / M4A）、自定义 FPS 抽帧、智能关键帧。
- **自动镜头分镜与 AI 素材包**：本地场景切换检测算法自动定位镜头切点，生成 **带时间戳的分镜预览图（`storyboard.png`）**，一键导出含 `manifest.json`、`README_AI_BRIEF.md`、`shots/` 与 `.zip` 的 **AI 视频分析素材包**。

### 3. 高品质音乐素材库与本地 DSP 鉴定
- **多平台歌曲信息与正版渠道识别**：粘贴网易云音乐、QQ音乐、Spotify、Apple Music 分享链接自动识别歌名、歌手、专辑、封面、时长与官方正版购买/收听渠道；同时支持授权音频直链及公开可下载音源。
- **严格防假无损与防升码率**：默认保留原始音质，前后端双重拦截有损转 FLAC/WAV 假无损及低码率升 320k MP3。
- **本地频谱与 DAW 级工作台**：内置 Radix-2 FFT 频谱截断检测（区分 Hi-Res / CD 真无损与低码率转码假无损）、60 FPS 交互式 Canvas 波形拖拽框选、本地 BPM 节奏与高潮段落自动识别标记、A–B 区间循环试听、淡入淡出剪辑导出，以及按 **歌手 / 专辑 / 情绪 / 风格 / 节奏 / 使用场景** 六维分类。
- **视频与音乐无缝联动**：支持在视频详情弹窗一键 **「提取配乐入音乐库」**、**倍速/逐帧拉片** 与 **原画 PNG 截帧**。

### 4. 隐私与合规原则
- **绝不擅自读取系统浏览器 Cookie**：平台高画质如需登录态，提供「设置 → 平台本地账号授权」应用内独立隔离登录窗口，可随时一键清除。
- **严格遵守版权保护**：不绕过任何平台的 DRM、付费墙或加密保护，不接入来路不明的第三方解析网站。
- **长期可维护**：支持在设置内直接从官方 GitHub Releases 独立检查与更新 `yt-dlp.exe`，提供一键脱敏诊断日志。

---

## 技术栈

- **桌面框架**：Electron 35 + Node.js 22 原生 SQLite (`node:sqlite`) + 本地 HTTP/1.1 字节范围流媒体服务
- **前端界面**：React 19 + TypeScript 5.8 + Tailwind CSS v4 + Vite 6 + Lucide Icons
- **内置开源引擎**：`yt-dlp` + `FFmpeg` + `FFprobe`

---

## 本地开发与打包

```bash
# 1. 安装依赖
npm install

# 2. 拉取官方 yt-dlp 与 FFmpeg 本地组件到 resources/bin/
node scripts/fetch-binaries.mjs

# 3. 构建并启动桌面应用
npm start

# 4. 运行端到端实测（视频解析下载 + 工具箱 + 音乐 DSP/防假无损）
npm run test:core
node scripts/test-music.mjs

# 5. 打包 Windows 安装包与单文件便携版 EXE
npm run pack:win

# 6. 创建 Windows 桌面快捷方式
node scripts/create-shortcut.mjs
```

---

## 文档导航

- [中文使用说明](docs/使用说明.md)
- [平台支持与实际测试结果清单](docs/平台支持与测试报告.md)
- [已知限制与长期维护说明](docs/维护与限制说明.md)
