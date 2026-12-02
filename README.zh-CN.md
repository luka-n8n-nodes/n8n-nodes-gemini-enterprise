# Gemini Enterprise × n8n 社区节点

[English](./README.md) | **简体中文**

在 n8n 中接入 **Google Gemini Enterprise**（Discovery Engine `streamAssist` API），自动化串联企业级问答与搜索、自定义无代码 Agent、深度研究（Deep Research）、图片生成与视频生成，并支持作为 n8n AI Agent 工具节点（`usableAsTool`）使用。

安装包：`@luka-cat-mimi/n8n-nodes-gemini-enterprise`。这是一个面向自托管 n8n 的社区节点包。

[能做什么](#use-cases) · [凭证配置](#credentials) · [开始使用](#start) · [核心特性](#features) · [功能范围](#resources) · [注意事项](#notes) · [本地开发](#development)

<a id="use-cases"></a>

## 能做什么

| 想解决的问题 | 工作流示例 |
| --- | --- |
| 企业知识问答与文件总结 | 触发器 → `Assistant and Chat`（`Ask / Chat`，可选传入输入图片/文档）→ 输出回答与引用来源 |
| 调用自定义无代码 Agent | 触发器 → `Assistant and Chat`（`Custom Agent / Chat ID`）→ 从列表选择 Agent → 获取结构化结果 |
| 自动化深度研究（Deep Research） | 输入研究主题 → `Deep Research`（`Research`）→ 导出 `.md` 报告与音频摘要 |
| 多模态图片 / 视频生成 | 输入提示词（及可选参考图）→ `Image` / `Video`（`Generate`）→ 下载生成的二进制媒体文件 |

<a id="credentials"></a>

## 凭证配置

节点支持两种 Google Cloud 认证方式：

| 凭证类型 | 认证方式 | 适用场景 | 必填字段 |
| --- | --- | --- | --- |
| **Gemini Enterprise OAuth2 API** (`geminiEnterpriseOAuth2Api`) | Google OAuth2 授权码流程 | 个人交互式使用，继承当前用户的企业数据权限 | `Project ID`、`Location`（`global` / `us` / `eu`）、`App / Engine ID`、Client ID & Secret |
| **Gemini Enterprise Service Account API** (`geminiEnterpriseServiceAccountApi`) | `RS256` JWT 签名（支持可选域内委派 `Impersonate a User`） | 无人值守的线上自动化工作流 | `Project ID`、`Location`、`App / Engine ID`、`Service Account Email`、`Private Key`、`Scope(s)`（默认 `https://www.googleapis.com/auth/cloud-platform`） |

两种凭证都会自动携带 `x-goog-user-project` 请求头，并按所选区域请求 `https://{location}-discoveryengine.googleapis.com`。

<a id="start"></a>

## 开始使用

1. **安装节点包**：在自托管 n8n 的 `Settings → Community nodes → Install` 中安装 `@luka-cat-mimi/n8n-nodes-gemini-enterprise`，或在本地构建后链接到 n8n。
2. **配置凭证**：选择 **OAuth2** 或 **Service Account**，填写 Google Cloud 的 `Project ID`、`Location`（`global` / `us` / `eu`）以及 Gemini Enterprise 的 `App / Engine ID`，点击测试连接确认通过。
3. **运行首个工作流**：添加 **Gemini Enterprise** 节点，选择 `Assistant and Chat` → `Ask / Chat`，输入提示词即可执行。

<a id="features"></a>

## 核心特性

| 特性 | 带来的便利 | 使用边界 / 说明 |
| --- | --- | --- |
| 输入文件上下文上传（`Input Data Field Name`） | 自动创建会话并通过 `v1alpha` `:addContextFile` 上传一个或多个二进制字段（逗号分隔，如 `data_1,data_2`），再携带 `fileIds` 调用 `v1alpha` `:streamAssist` | 需确保 GCP 项目已开通 `AssistantService.AddContextFile` 白名单 |
| 生成媒体与文件自动下载 | 通过 `:downloadFile?alt=media` 自动下载生成结果到二进制字段；支持逗号分隔指定 `Output Binary Property` 和 `Output File Name` | 自动过滤内部的 `application/json+suggestions` 推荐追问数据 |
| 两步式 Deep Research | 自动在同一会话中执行“生成研究计划 → 发送 `Start Research`”，支持导出 `.md` 报告（含 UTF-8 BOM 与引用链接）及音频摘要 | 第 2 步默认超时时间为 30 分钟（可在 `Options` 中自定义） |
| 自定义 Agent 动态检索 | 支持通过 `:listAvailableAgentViews` 动态搜索并选择后台无代码 Agent，也支持直接输入 Agent ID | 自定义 Agent 默认使用其在 Gemini Enterprise 后台绑定的模型 |
| 输出携带 `session` | 所有操作输出 JSON 均会附带本次会话路径 `session`（以及 `status`、`text`、`files`、`references` 等） | 方便下游节点追踪或串联后续会话请求 |
| 批次与超时控制 | 支持在 `Options` 中配置并发批次大小（`Batching`）与请求超时时间（`Timeout`） | 默认超时：问答/生图 2 分钟、生视频 10 分钟、深度研究 30 分钟 |

<a id="resources"></a>

## 功能范围

| 资源（Resource） | 操作（Operation） | 说明 |
| --- | --- | --- |
| **Assistant and Chat** (`chat`) | **Ask / Chat** (`ask`) | 调用默认助手（带网页搜索增强）或自定义 Agent / Chat ID；支持传入上下文文件并下载生成文件 |
| **Deep Research** (`deepResearch`) | **Research** (`research`) | 两步式深度研究，返回 `researchPlan`、`report`、`references`，可选导出 `.md` 与音频附件 |
| **Image** (`image`) | **Generate an Image** (`generate`) | 通过 `toolsSpec.imageGenerationSpec` 生成图片并输出二进制文件 |
| **Video** (`video`) | **Generate a Video** (`generate`) | 通过 `toolsSpec.videoGenerationSpec` 生成视频并输出二进制文件 |

<a id="notes"></a>

## 注意事项

- **输入文件上传（`addContextFile`）**：需要 GCP 项目已开通 `AssistantService.AddContextFile`（`ASSISTANT_USER` & `SPARK_PREVIEW`）白名单；未开通时该接口会返回 `404 Method not found.`。
- **自定义 Agent 模型报错（`MODEL_NOT_ENABLED`）**：自定义 Agent 会强制使用其在 Gemini Enterprise 后台配置的模型，请确认管理员已在后台启用对应模型。
- **IAM 权限**：请确保 OAuth 账号或 Service Account 具备项目下的 `roles/discoveryengine.user`（或 `editor`）角色权限。

<a id="development"></a>

## 本地开发

```bash
npm install
npm run build      # 编译 TypeScript 并拷贝图标资源
npm run typecheck  # 仅做类型检查
npm test           # 运行 Vitest 单元测试
```

## 许可证

[MIT](./package.json)
