# Gemini Enterprise × n8n Community Node

**English** | [简体中文](./README.zh-CN.md)

Connect **Google Gemini Enterprise** (Discovery Engine `streamAssist` API) in n8n to automate enterprise Q&A, custom no-code agents, Deep Research, image generation, and video generation. Also supports `usableAsTool` for n8n AI Agent workflows.

Package name: `@luka-cat-mimi/n8n-nodes-gemini-enterprise`. This is a community node package for self-hosted n8n.

[What it can do](#use-cases) · [Credentials](#credentials) · [Getting started](#start) · [Features](#features) · [Resources & Operations](#resources) · [Notes](#notes) · [Development](#development)

<a id="use-cases"></a>

## What it can do

| Goal | Workflow example |
| --- | --- |
| Enterprise Q&A & summarization | Trigger → `Assistant and Chat` (`Ask / Chat`) with optional input binary files → Send answer & citations |
| Run a custom No-Code Agent | Trigger → `Assistant and Chat` (`Custom Agent / Chat ID`) → Select agent from list → Process structured output |
| Automated Deep Research | Topic input → `Deep Research` (`Research`) → Export `.md` report & audio summary |
| Multimodal image / video generation | Prompt (and optional reference image) → `Image` / `Video` (`Generate`) → Download binary media |

<a id="credentials"></a>

## Credentials

The node supports two Google Cloud authentication methods:

| Credential | Auth flow | Best for | Required fields |
| --- | --- | --- | --- |
| **Gemini Enterprise OAuth2 API** (`geminiEnterpriseOAuth2Api`) | Google OAuth2 Authorization Code | Interactive / user-scoped access inheriting user permissions | `Project ID`, `Location` (`global` / `us` / `eu`), `App / Engine ID`, OAuth Client ID & Secret |
| **Gemini Enterprise Service Account API** (`geminiEnterpriseServiceAccountApi`) | `RS256` JWT + optional domain-wide delegation (`Impersonate a User`) | Unattended production workflows | `Project ID`, `Location`, `App / Engine ID`, `Service Account Email`, `Private Key`, `Scope(s)` (default: `https://www.googleapis.com/auth/cloud-platform`) |

Both credentials automatically send the `x-goog-user-project` header and route requests to `https://{location}-discoveryengine.googleapis.com`.

<a id="start"></a>

## Getting started

1. **Install the node package**: In self-hosted n8n, install `@luka-cat-mimi/n8n-nodes-gemini-enterprise` via `Settings → Community nodes → Install`, or link the built package locally.
2. **Create a credential**: Choose **OAuth2** or **Service Account**, fill in your Google Cloud `Project ID`, `Location` (`global`, `us`, or `eu`), and Gemini Enterprise `App / Engine ID`, then verify the connection.
3. **Run your first workflow**: Add the **Gemini Enterprise** node, select `Assistant and Chat` → `Ask / Chat`, enter a prompt, and execute.

<a id="features"></a>

## Features

| Feature | What it provides | Notes |
| --- | --- | --- |
| Context file upload (`Input Data Field Name`) | Creates a session and uploads one or more binary fields (comma-separated, e.g. `data_1,data_2`) via `v1alpha` `:addContextFile`, then passes `fileIds` to `v1alpha` `:streamAssist` | Requires `AssistantService.AddContextFile` allowlist on the GCP project |
| Output media & file handling | Automatically downloads generated files via `:downloadFile?alt=media` into binary fields; supports comma-separated `Output Binary Property` & `Output File Name` | Filters out internal `application/json+suggestions` payloads |
| Two-step Deep Research | Automatically runs plan generation then `"Start Research"` in the same session, with optional `.md` report (with UTF-8 BOM & citations) and audio summary downloads | Default step-2 timeout is 30 minutes (configurable) |
| Custom Agent lookup | Dynamic searchable dropdown (`searchAgents`) backed by `:listAvailableAgentViews`, or enter an Agent ID directly | Custom agents use the model configured in Gemini Enterprise |
| Session output | Returns `session` in the output JSON alongside `status`, `text`, `files`, and `references` | Useful for downstream tracking or multi-step workflows |
| Batching & timeout | Configurable per-batch concurrency (`Batching`) and per-request `Timeout` in `Options` | Defaults: 2 minutes for images/chat, 10 minutes for video, 30 minutes for Deep Research |

<a id="resources"></a>

## Resources & Operations

| Resource | Operation | Description |
| --- | --- | --- |
| **Assistant and Chat** (`chat`) | **Ask / Chat** (`ask`) | Query the default assistant (with web grounding) or a Custom Agent / Chat ID; supports input files and downloading generated files |
| **Deep Research** (`deepResearch`) | **Research** (`research`) | Two-step Deep Research returning `researchPlan`, `report`, `references`, optional `.md` report, and optional audio summary |
| **Image** (`image`) | **Generate an Image** (`generate`) | Generate images via `toolsSpec.imageGenerationSpec` and output binary image(s) |
| **Video** (`video`) | **Generate a Video** (`generate`) | Generate videos via `toolsSpec.videoGenerationSpec` and output binary video |

<a id="notes"></a>

## Notes

- **Uploading input files (`addContextFile`)**: Your Google Cloud project must have `AssistantService.AddContextFile` (`ASSISTANT_USER` & `SPARK_PREVIEW`) enabled. Without this allowlist, `:addContextFile` returns `404 Method not found.`.
- **Custom Agent model errors (`MODEL_NOT_ENABLED`)**: Custom agents use the model bound in the Gemini Enterprise admin console; ensure that model is enabled by your admin.
- **IAM permissions**: Ensure the OAuth user or Service Account has `roles/discoveryengine.user` (or `editor`) on the target project.

<a id="development"></a>

## Development

```bash
npm install
npm run build      # Compile TypeScript and copy icons
npm run typecheck  # Type-check without emitting
npm test           # Run Vitest unit tests
```

## License

[MIT](./package.json)
