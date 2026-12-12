# AGENTS.md

本文件定义 Nola Translator 仓库中 AI 编程助手的工作规范。

**核心原则：优先完成任务、遵循现有架构、控制修改范围、验证实际结果、尊重用户决策。**

相关资源：设计规范 [DESIGN.md](./docs/design-system/DESIGN.md)、设计文档 `docs/design-system/`、工程规约 `docs/design-system/engineering/`、帮助文档 `docs/help-docs/`、项目 Skills `./skills/`。

## 1. 工作原则

### 1.1 任务执行

- 先理解目标并定位相关代码，再开展修改；按需查阅项目文档，无答案再查其他资料。
- 最小完整改动：复用现有抽象，不重构无关模块、不无故引入依赖、不改变未要求的行为。
- **未经用户允许，不得新增测试文件或测试脚本；不得主动运行完整测试套件，仅按第 5 节做必要验证。**
- 保留用户和其他 Agent 的已有修改；编码前优先调研 Github 已有项目。

### 1.2 Skill 调用

用户点名的 Skill 必须读取；其余只加载当前任务需要的技能。优先使用环境已注册的同名技能，未注册时读取 `./skills/` 仓库副本的 `SKILL.md`。

| Skill | 何时调用 |
| --- | --- |
| [ponytail](./skills/DietrichGebert/ponytail/ponytail/SKILL.md) / [ponytail-review](./skills/DietrichGebert/ponytail/ponytail-review/SKILL.md) / [ponytail-audit](./skills/DietrichGebert/ponytail/ponytail-audit/SKILL.md) | 编写、修复或重构代码时控制改动范围；后两者分别审查单次改动、审查全仓库，仅输出结果。 |
| [security-audit](./skills/security-audit/SKILL.md) | 安全问题、漏洞分析；仅在明确要求完整审计或渗透测试时进入完整流程。 |
| [antislop](./skills/antislop/SKILL.md) 及 [-ui](./skills/antislop-ui/SKILL.md) / [-human](./skills/antislop-human/SKILL.md) / [-layoutmobile](./skills/antislop-layoutmobile/SKILL.md) / [-copywriting](./skills/antislop-copywriting/SKILL.md) / [-code](./skills/antislop-code/SKILL.md) | 检查界面、文案、注释中的模板化表达；子技能分别覆盖视觉、可访问性、响应式、文案、注释。 |
| [humanizer-zh](./skills/humanizer-zh/SKILL.md) | 润色已有中文文章或文档，保留原意。 |
| [shadcn](./skills/shadcn-ui/ui/shadcn/SKILL.md) / [migrate-radix-to-base](./skills/shadcn-ui/ui/migrate-radix-to-base/SKILL.md) | shadcn/ui 组件开发；迁移仅在明确要求时调用。 |
| [assistant-ui](./skills/assistant-ui/skills/assistant-ui/SKILL.md) | 工作台 Assistant-ui 界面、运行时、工具卡片及会话集成。 |

## 2. 技术架构与代码入口

### 2.1 技术栈

| 领域 | 技术与架构 |
| --- | --- |
| 桌面端 | Electron + React + TypeScript，electron-vite |
| UI | Tailwind CSS v4 + shadcn/ui（Base UI） + Assistant-UI + MagicUI |
| 后端 | Electron + Python 3.12 + FastAPI|

### 2.2 目录索引


```text
src/main/                  Electron 主进程：backend-*（v2 后端启动、会话、音频、浏览器接入）、
                           model-gateway.ts、screen-translation.ts、video-translation.ts、game-*（档案、Hook、浮动字幕、Unity）、
                           comic*.ts、workbench.ts、meeting-mode.ts、performance-monitor-window.ts、
                           glossary-store.ts、word-rules-store.ts、desktop-data*.ts、offline-*、agent-*
src/preload/               contextBridge
src/shared/                类型、Zod、默认值与协议、多语言窗口名称、video-translation.ts（视频翻译任务协议）
src/renderer/              application.tsx（容器、页面与导航注册）、available-models.ts（模型目录与回退）、
                           bridge/、store/、i18n/、theme/（设计 token 与排版样式）
  components/              ui/（shadcn/Base UI）、assistant-ui/native/（官方 Elements 源码）、
                           primitives/、reading/、notes/、home/
  features/                home、workspace、overlay、workbench、model-gateway、meeting、screen、game、video、
                           comic、settings、voices、models、records、onboarding
  独立入口                 index.html、screen.html、performance-monitor.html
  引导演示                 features/onboarding/，通过 #/onboarding 或设置中的新手引导入口访问
engine/nola_translator_engine/backend/   FastAPI 后端：gateway/、comics/、screen_ocr.py、
                           comic_inpaint.py、glossary.py、latency.py、meeting*.py
engine/contracts/v2/       生成的 v2 协议
engine/tests/backend/      后端与流水线测试
browser/extension/         扩展：providers / provider-runtime、speech-runtime、offscreen 与 tab-audio、
                           content*、popup 与 sidepanel、glossary-*、translation-cache、i18n/、floating/
browser/native_host/       Native Messaging 主机
browser/tests/             扩展测试
docs/                      help-docs/（用户文档与 VitePress 文档首页）、design-system/（设计规范、组件与工程规约）、
                           media-src/、scripts/、public/、PRD/
native/game-hook/          Windows Hook 辅助进程源码
scripts/                   构建与运行时管理（含 build-game-hook.ps1）
assets/brand/、skills/     品牌资源、项目 Skills
```

## 3. 前端与国际化

### 3.1 视觉规范

修改界面、文档示例或截图前，完整阅读 [DESIGN.md](./docs/design-system/DESIGN.md) 及设计文档中对应的原则与组件章节，视觉数值通过 `src/renderer/theme/` 的现有设计 token 实现，不新增无依据的硬编码值。

### 3.2 国际化

语言偏好：`auto`、`zh-CN`、`zh-TW`、`zh-HK`、`ko`、`ja`、`en`。

### 3.3 个人偏好

- 优先复用已有组件/项目使用的组件库&图标库
- 相关报错请使用 Toast 通知条显示，不在原页面上显示
- 优先 Github 调研后再设计

## 4. 工程规约

编码、注释、提交信息及工程文档统一遵循 `docs/design-system/engineering/` 下的规约，修改前按技术栈和任务阅读对应章节。

## 5. 构建与验证

常用命令（完整列表见 package.json）：

```bash
npm run dev / typecheck / build
npm run build:browser / package:browser / build:browser-host
npm run build:game-hook / build:game-unity
npm run build:python / dist:win
npm run docs:dev / docs:build / docs:media
```

## 6. Git、协作与权限边界

**工作区保护**

- 修改前检查相关文件及工作区状态；多 Agent 并行前执行 `git status --porcelain -uall`，识别已有修改、未跟踪文件及潜在冲突，不覆盖他人成果。
- 并行任务须明确文件所有权，同一文件不可由多个 Worker 同时修改；仅在任务独立、并行有实际收益时拆分子 Agent。

**Git Commit**

- 提交信息、分支和标签命名遵循 [Git 规约](./docs/design-system/engineering/engineering/git.md)。
- **未经用户确认，不得执行 Git Commit。** 需要提交/推送时：完成修改及验证，在独立代码块给出拟议提交信息，用户确认提交信息后再提交/推送。

**受保护文件**（未经当前任务明确授权不修改）

- 本文件既有规则、`docs/design-system/DESIGN.md`、`README*`、`docs/` 下的用户文档与内部 PRD、其他用户明确声明受保护的文件。
- 需要修改时先提出可审阅的变更内容；用户已明确批准具体文件及修改内容时，无需重复确认。

**维护**

- 项目结构变更必须同步更新第 2 节目录索引；更新本文件前提醒用户校对涉及的结构变化。
- 不因无关任务自行改写既有规则；发现规范过时、矛盾或缺失时先说明并提出建议；未经授权不以"整理规则"为由删除既有约束。

**文档规范**

- 用户文档沿用既有大纲；文档图片存放于 `docs/public/docs-image/{语言代码}/{文档分类}/{文章名}/`，采用有意义的文件名并通过 `/docs-image/` 引用，不同语言分别保存图片副本。
- `docs/PRD/` 只存内部需求及架构文档。

## 7. 待确认补充

未经用户同意，不直接修改前述正式规则。新增或调整规则先在本节按"规则内容、修改原因、涉及范围"提出，获批准后方可合并至对应章节。
