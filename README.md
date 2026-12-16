# 知序论文工作台 (Zhixu Workbench)

> Local-first academic thesis writing, literature management, PDF reading/annotation, AI-assisted evidence verification, and visual research workflow workbench.

**知序论文工作台**是一套本地优先（Local-First）的学术论文写作与科研辅助工作台，集成了正文写作与三级目录规划、文献馆藏与多源检索、内置 PDF 精读与分栏批注、AI 辅助写作与全文证据回查、结构化审阅与定稿预检，以及可视化研究工作流画布。

---

## 核心功能

- **正文写作与三级目录**：支持正文编辑、三级目录联动、写作规划器、多项目切换与 Word（`.docx`）导出。
- **本地文献馆藏与批量处理**：支持文献题录管理、AI 扫描预填批量收录，以及 BibTeX / RIS / CSV / TXT / JSON 五种格式批量导出与安全移除。
- **内置 PDF 阅读工作台**：支持 PDF 缩放、自由手绘与形状批注、选区 AI 提取、左写右读分栏联动，以及 Windows 环境下的扫描件 OCR 支持。
- **多源学术检索与外部集成**：内置基于 OpenAlex、Crossref 与随仓分发的 DOAB CC0 图书目录（`doab.json.gz`）的基础检索（无需付费密钥即可试用），并支持可选配置万方数据、Zotero 网页库/本机客户端与 DeepL 阅读翻译。
- **AI 助手、证据回查与定稿预检**：支持对话式写作辅助、全文证据定位回查与撤销、双模型结构化审阅，以及投稿前的多维度定稿预检。
- **可视化研究工作流画布**：内置研究工作流节点画布，支持模板运行、暂停与人工修订、下游重跑及写回文稿。
- **本地存储与整站备份**：基于 IndexedDB 冷热分层与本地 SQLite/文件存储，支持一键导出与恢复完整工作台 JSON 备份。

---

## 目录结构

```text
zhixu-workbench/
├── 论文写作工作台-HTML版/     # 前端应用（零构建原生 HTML/CSS/JS 模块与静态资源）
├── research-onboarding/      # Node.js 后端服务、AI 代理、Pi Harness 与端到端回归测试集
├── docs/                     # 备份恢复、Zotero/DeepL 集成与结构化审阅使用说明
├── .env.example              # 环境变量配置模板
├── 打开论文工作台.vbs         # Windows 静默启动脚本（后台启动并打开浏览器）
├── 启动论文工作台-真实检索.cmd # Windows 控制台启动脚本
└── LICENSE                   # MIT 开源协议
```

---

## 环境要求

- **Node.js >= 24**（服务端使用内置 `node:sqlite` 模块）
- **npm** 与 **pnpm**（`research-onboarding/pi-harness` 子目录使用 `pnpm-lock.yaml`）
- **Python 3**（可选，仅在使用 Windows `.vbs` / `.cmd` 一键启动脚本时用于 `start-live.py`）
- **Google Chrome**（可选，仅运行自动化端到端测试与 CDP 性能基准时使用）

---

## 快速开始

### 1. 配置环境变量（可选）

本地写作、PDF 阅读以及基础的 DOAB / OpenAlex / Crossref 检索无需付费密钥即可运行。如需启用 AI 助手、万方检索或 DeepL 翻译，请先复制环境变量模板：

```bash
cp .env.example .env
```

按需在 `.env` 中填入对应密钥（密钥仅在服务端读取，不会下发到前端页面）。

### 2. 安装依赖

```bash
cd research-onboarding
npm install --legacy-peer-deps
pnpm --dir pi-harness install --frozen-lockfile
```

### 3. 运行自检并启动服务

```bash
npm run check
npm start
```

启动后在浏览器中访问：`http://127.0.0.1:8766/`

> Windows 用户在完成依赖安装与 `.env` 配置后，也可直接双击根目录下的 `打开论文工作台.vbs` 或运行 `启动论文工作台-真实检索.cmd` 启动工作台。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8766` | 本地 HTTP 服务端口 |
| `ZHIXU_DATA_DIR` | 空（默认目录） | 服务端持久化数据目录 |
| `QIANWEN_API_KEY` | 空 | 通义千问 API 密钥（可选） |
| `DEEPSEEK_API_KEY` | 空 | DeepSeek API 密钥（可选） |
| `LONGCAT_API_KEY` | 空 | LongCat API 密钥（可选） |
| `AI_DEFAULT_PROVIDER` | `qwen` | 结构化审阅默认主模型（`qwen` / `deepseek`） |
| `AI_QUOTA_ENABLED` | `0` | 是否启用本地 AI 调用配额限制 |
| `WFDATA_APP_KEY` | 空 | 万方开放平台 AppKey（可选） |
| `OPENALEX_API_KEY` | 空 | OpenAlex 提升请求额度密钥（可选） |
| `DEEPL_API_KEY` | 空 | DeepL 阅读翻译 API 密钥（可选） |
| `REVIEW_CROSS_CHECK` | `0` | 设为 `1` 时启用双模型交叉复核 |
| `REVIEW_REQUIRE_SOURCES` | `0` | 设为 `1` 时要求 AI 写作前绑定项目题录 |
| `REVIEW_BLOCK_UNVERIFIED_EXPORT` | `0` | 设为 `1` 时拦截包含未核对引用的导出 |
| `WORKBENCH_DISABLE_LOCAL_INTEGRATIONS` | `0` | 服务端部署时设为 `1`，禁用本机 Zotero 探测等本地集成 |

---

## 安全与隐私提示

- 服务端默认仅绑定 `127.0.0.1` 回环地址，面向单机单用户本地使用设计。
- 请勿在未配置身份认证、授权隔离、HTTPS 与限流策略的情况下将本服务直接暴露到公网。
- 所有模型与检索 API 密钥仅存于服务端环境变量（或本地 `.env`），不会进入前端代码或浏览器备份文件。

---

## 自动化测试与性能基准

运行全量端到端门禁测试（37 项回归）：

```bash
cd research-onboarding
npm test
```

也可通过 `run-workbench-gate.cjs` 查看清单或按关键词过滤运行：

```bash
node run-workbench-gate.cjs --list
node run-workbench-gate.cjs --only phase5-split
```

运行 CDP 重负载性能基准测试：

```bash
node benchmark-workbench-perf.cjs --chars 70000 --snapshots 25
```

---

## 更多文档

- [备份与恢复使用说明](docs/backup-and-restore.md)
- [Zotero 与 DeepL 接入说明](docs/zotero-and-translation.md)
- [结构化审阅配置说明](docs/structured-review.md)
- [服务器持续运行参考说明](research-onboarding/deploy/服务器运行准备.md)

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
