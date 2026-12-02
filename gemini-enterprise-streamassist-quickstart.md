# Gemini Enterprise StreamAssist 快速试用与多模态传图验证指南

> 本文面向需要接入 Google Cloud **Gemini Enterprise**（底层为 Discovery Engine `streamAssist` API）的研发与测试团队。带你在 10 分钟内完成从会话创建、内置生图、图片下载，到多模态文件引用（`fileIds`）与外部图片上传（`addContextFile`）的全链路验证，并重点标注实测中极易踩坑的 API 版本差异与白名单排查方法。

---

## 写在前面：实测核心结论

在正式动手之前，先同步几条基于真实线上环境验证后的关键结论，可以帮你省去大量排查时间：

1. **不能在 `streamAssist` 请求体中直接内嵌图片数据**：必须先让图片成为某个 Session 下的上下文文件并拿到 `fileId`，再在 `streamAssist` 中同时传入该 `session` 路径和 `fileIds` 数组。
2. **`fileIds` 字段目前仅在 `v1alpha` 可用**：实测在 `v1` 和 `v1beta` 版本的 `streamAssist` 中传入 `fileIds` 均会直接返回 `400 Unknown name "fileIds": Cannot find field.`；只有切换到 **`v1alpha`** 才能正常识别并读取文件。
3. **纯对话与生图工具在 `v1` 即可稳定跑通**：`sessions.create`、基础问答、`toolsSpec.imageGenerationSpec`（内置生图）以及 `:downloadFile?alt=media`（下载生成图）在 `v1` 版本下均可正常调用。
4. **`addContextFile` 外部上传接口存在项目可见性/白名单限制**：虽然官方文档列出了 `sessions/{SESSION_ID}:addContextFile`，但如果项目未开通该接口白名单，调用 `v1`/`v1beta`/`v1alpha` 均会返回 JSON 格式的 `404 Method not found.`。本文提供了专门的连通性自检步骤与工单申请清单。

---

## 一、整体验证链路一览

为了避免“第一步卡在白名单就测不了后续能力”，建议研发按下面三个阶段循序渐进地验证：

```mermaid
flowchart TD
    A["阶段 A：基础链路验证 (v1)"] --> A1["创建 Session 或首次调用 streamAssist"]
    A1 --> A2["开启 toolsSpec.imageGenerationSpec 生成图片"]
    A2 --> A3["通过 downloadFile 下载生成的 PNG 图片"]
    A3 --> B["阶段 B：fileIds 传图闭环验证 (v1alpha)"]
    B --> B1["将阶段 A 拿到的真实 fileId 传入 v1alpha streamAssist"]
    B1 --> B2["验证模型准确读取并描述图片内容"]
    B2 --> C["阶段 C：外部图片上传自检 (addContextFile)"]
    C --> C1["调用 sessions/{SESSION_ID}:addContextFile 上传本地 Base64 图片"]
    C1 -->|"HTTP 200 返回 fileId"| C2["结合 v1alpha streamAssist 完成外部参考图问答/生图"]
    C1 -->|"HTTP 404 Method not found"| C3["确认属于项目白名单受限，提交 Google Cloud 支持工单"]
```

---

## 二、环境准备与参数配置

### 1. 收集应用基本信息

登录 Google Cloud 控制台，进入 **Gemini Enterprise -> 应用** 页面，确认以下四个参数：

| 参数名 | 说明 | 获取位置 / 示例 |
| :--- | :--- | :--- |
| `PROJECT_ID` | Google Cloud 项目 ID | 控制台顶部项目选择器，例如 `my-gcp-project` |
| `LOCATION` | 应用所在多区域位置 | 应用列表“位置”列，取值为 `global`、`us` 或 `eu` |
| `ENDPOINT_LOCATION` | API 域名前缀 | 必须与 `LOCATION` 保持完全一致（见下表） |
| `APP_ID` | Gemini Enterprise 应用 ID（Engine ID） | 应用列表“ID”列，例如 `my-gemini-enterprise-app` |

多区域端点对照关系：

| `LOCATION` | `ENDPOINT_LOCATION` | 完整域名 |
| :--- | :--- | :--- |
| `global` | `global` | `https://global-discoveryengine.googleapis.com` |
| `us` | `us` | `https://us-discoveryengine.googleapis.com` |
| `eu` | `eu` | `https://eu-discoveryengine.googleapis.com` |

### 2. 本地认证与权限要求

确保本机已安装 `gcloud` CLI 并完成登录，且当前账号（或服务账号）对目标项目具备 Discovery Engine 相关权限（例如 `roles/discoveryengine.user` 或更高权限，执行 `addContextFile` 需包含 `discoveryengine.sessions.addContextFile`）：

```bash
# 登录并设置默认项目（若使用服务账号，可使用 activate-service-account）
gcloud auth login
gcloud config set project "YOUR_PROJECT_ID"

# 验证能够正常获取 Access Token
gcloud auth print-access-token | wc -c
```

### 3. 导出测试环境变量

**Linux / macOS (Bash / Zsh)：**

```bash
export PROJECT_ID="YOUR_PROJECT_ID"
export LOCATION="us"                  # 按实际区域修改：global / us / eu
export ENDPOINT_LOCATION="us"         # 必须与 LOCATION 一致
export APP_ID="YOUR_APP_ID"
export BASE_HOST="https://${ENDPOINT_LOCATION}-discoveryengine.googleapis.com"
export ACCESS_TOKEN="$(gcloud auth print-access-token)"
```

**Windows (PowerShell)：**

```powershell
$env:PROJECT_ID = "YOUR_PROJECT_ID"
$env:LOCATION = "us"                  # 按实际区域修改：global / us / eu
$env:ENDPOINT_LOCATION = "us"         # 必须与 LOCATION 一致
$env:APP_ID = "YOUR_APP_ID"
$env:BASE_HOST = "https://$($env:ENDPOINT_LOCATION)-discoveryengine.googleapis.com"
$env:ACCESS_TOKEN = (gcloud auth print-access-token).Trim()
```

---

## 三、分步实战测试（Curl 示例）

以下示例以 Bash 语法编写。建议按顺序执行并保存中间返回的 `SESSION_NAME`、`SESSION_ID` 和 `FILE_ID`。

### 阶段 A：基础会话、生图与文件下载（使用 `v1`）

#### Step 1：创建 Session

你可以显式调用 `sessions.create` 创建一个会话，用于后续承载对话与上下文文件：

```bash
curl -s -X POST \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "X-Goog-User-Project: ${PROJECT_ID}" \
  "${BASE_HOST}/v1/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/sessions" \
  -d '{
    "userPseudoId": "quickstart-test-user-01"
  }'
```

预期返回（HTTP 200）：

```json
{
  "name": "projects/123456789012/locations/us/collections/default_collection/engines/YOUR_APP_ID/sessions/9460940155640896854",
  "state": "IN_PROGRESS",
  "userPseudoId": "quickstart-test-user-01",
  "startTime": "2026-11-27T10:00:00.000000Z",
  "endTime": "2026-11-27T10:00:00.000000Z"
}
```

将返回结果中的 `name` 完整路径以及末尾的会话数字 ID 保存为环境变量：

```bash
export SESSION_NAME="projects/123456789012/locations/us/collections/default_collection/engines/YOUR_APP_ID/sessions/9460940155640896854"
export SESSION_ID="9460940155640896854"
```

> 提示：如果在首次调用 `streamAssist` 时不传 `session` 字段，服务端也会自动创建一个新会话，并在响应的 `sessionInfo.session` 字段中返回完整路径。

#### Step 2：调用 `streamAssist` 触发生图工具（`imageGenerationSpec`）

在 `v1` 版本的 `streamAssist` 中，通过 `toolsSpec.imageGenerationSpec` 可以启用内置图像生成能力：

```bash
curl -s -X POST \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "X-Goog-User-Project: ${PROJECT_ID}" \
  "${BASE_HOST}/v1/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/assistants/default_assistant:streamAssist" \
  -d "{
    \"session\": \"${SESSION_NAME}\",
    \"query\": {
      \"text\": \"帮我生成一张放在极简木桌上的白色陶瓷咖啡杯照片\"
    },
    \"toolsSpec\": {
      \"imageGenerationSpec\": {}
    }
  }"
```

预期返回（HTTP 200，流式 JSON 数组，关键片段如下）：

```json
[
  {
    "answer": {
      "state": "IN_PROGRESS",
      "replies": [
        {
          "groundedContent": {
            "content": {
              "role": "model",
              "file": {
                "mimeType": "image/png",
                "fileId": "3f38f29e-8d3d-42b2-9af2-b5bd285708c3"
              }
            }
          }
        }
      ]
    },
    "sessionInfo": {
      "session": "projects/123456789012/locations/us/collections/default_collection/engines/YOUR_APP_ID/sessions/9460940155640896854"
    }
  }
]
```

记录响应中返回的 `fileId`：

```bash
export GENERATED_FILE_ID="3f38f29e-8d3d-42b2-9af2-b5bd285708c3"
```

#### Step 3：下载生成的图片到本地

拿到 `fileId` 后，可以通过会话的 `:downloadFile` 接口（注意加上 `alt=media` 参数）把生成的 PNG 原图下载下来肉眼验收：

```bash
curl -L -X GET \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "X-Goog-User-Project: ${PROJECT_ID}" \
  "${BASE_HOST}/v1/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/sessions/${SESSION_ID}:downloadFile?fileId=${GENERATED_FILE_ID}&alt=media" \
  -o generated_cup.png
```

如果本地生成的 `generated_cup.png` 可以正常打开预览，说明基础对话、生图工具与会话文件存储链路已全部打通。

---

### 阶段 B：验证 `fileIds` 多模态识图闭环（必须使用 `v1alpha`）

> 重要提醒：这一步请务必使用 **`v1alpha`** 路径。如果你在 `v1` 或 `v1beta` 的 `streamAssist` 请求体里传入 `fileIds`，接口会直接报 `400 Invalid JSON payload received. Unknown name "fileIds": Cannot find field.`。

直接复用阶段 A 中生成并保存在当前会话里的 `GENERATED_FILE_ID`，在 **`v1alpha`** 下让模型读取该图片并回答问题：

```bash
curl -s -X POST \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "X-Goog-User-Project: ${PROJECT_ID}" \
  "${BASE_HOST}/v1alpha/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/assistants/default_assistant:streamAssist" \
  -d "{
    \"session\": \"${SESSION_NAME}\",
    \"fileIds\": [\"${GENERATED_FILE_ID}\"],
    \"query\": {
      \"text\": \"请用一句话描述这张图片里物体的颜色和桌面材质。\"
    }
  }"
```

预期效果（HTTP 200）：模型会加载该会话中的 `fileId` 图片文件，并返回与画面一致的准确描述（例如“一张置于极简实木桌面上、装有深色咖啡的白色陶瓷咖啡杯照片”）。这证明当前应用的多模态 `fileIds` 引用链路本身是完全正常的。

---

### 阶段 C：通过 `addContextFile` 上传外部本地图片（连通性自检）

如果你的业务需要上传客户本地的产品参考图，再交给 `streamAssist` 识图或做参考图生图，就需要先调用 `sessions/{SESSION_ID}:addContextFile`。

#### Step 1：将本地图片编码为纯 Base64 字符串

注意 `fileContents` 必须是纯 ASCII Base64 字符串，**绝对不能**拼接 `data:image/jpeg;base64,` 前缀，也不能包含换行符：

```bash
# Linux
export BASE64_IMAGE="$(base64 -w 0 ./reference_product.jpg)"

# macOS
export BASE64_IMAGE="$(base64 -i ./reference_product.jpg | tr -d '\n')"
```

#### Step 2：调用 `addContextFile` 上传图片

```bash
curl -s -X POST \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "X-Goog-User-Project: ${PROJECT_ID}" \
  "${BASE_HOST}/v1alpha/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/sessions/${SESSION_ID}:addContextFile" \
  -d "{
    \"fileName\": \"reference_product.jpg\",
    \"mimeType\": \"image/jpeg\",
    \"fileContents\": \"${BASE64_IMAGE}\"
  }"
```

根据项目是否已开通该接口白名单，会出现以下两种结果：

- **情况 1：接口已放通（HTTP 200）**
  返回新的 `fileId` 与 `tokenCount`：
  ```json
  {
    "session": "projects/123456789012/locations/us/collections/default_collection/engines/YOUR_APP_ID/sessions/9460940155640896854",
    "fileId": "11157546467692423460",
    "tokenCount": "258"
  }
  ```
  拿到该 `fileId` 后，即可直接调用 **`v1alpha`** 的 `streamAssist` 执行参考图生图：
  ```bash
  export UPLOADED_FILE_ID="11157546467692423460"

  curl -s -X POST \
    -H "Authorization: Bearer ${ACCESS_TOKEN}" \
    -H "Content-Type: application/json" \
    -H "X-Goog-User-Project: ${PROJECT_ID}" \
    "${BASE_HOST}/v1alpha/projects/${PROJECT_ID}/locations/${LOCATION}/collections/default_collection/engines/${APP_ID}/assistants/default_assistant:streamAssist" \
    -d "{
      \"session\": \"${SESSION_NAME}\",
      \"fileIds\": [\"${UPLOADED_FILE_ID}\"],
      \"query\": {
        \"text\": \"请参考这张产品图，帮我生成一张放在极简木桌上的海报图\"
      },
      \"toolsSpec\": {
        \"imageGenerationSpec\": {}
      }
    }"
  ```

- **情况 2：接口尚未对当前项目放通（HTTP 404 JSON 错误）**
  如果返回如下 JSON 错误（注意：返回的是结构化 JSON，而非 Google 网关的 HTML 404 页面）：
  ```json
  {
    "error": {
      "code": 404,
      "message": "Method not found.",
      "status": "NOT_FOUND"
    }
  }
  ```
  说明你的 URL 路径格式没有写错，而是当前 GCP 项目尚未在 `AssistantService.AddContextFile` 的接口白名单（Allowlist）中。请直接参考第五节中的工单模板联系 Google Cloud 支持团队申请开通。

---

## 四、一键自动化验证脚本（Python 3，零依赖）

为了让研发同事能够一键复现并输出清晰的验证报告，下面提供一段仅依赖 Python 标准库的测试脚本。将其保存为 `verify_stream_assist.py`，修改顶部 4 个配置项后直接运行即可。

```python
import base64
import json
import os
import subprocess
import urllib.error
import urllib.request

# ================= 请按实际环境修改以下配置 =================
PROJECT_ID = "YOUR_PROJECT_ID"
LOCATION = "us"                   # global / us / eu
ENDPOINT_LOCATION = "us"          # 必须与 LOCATION 一致
APP_ID = "YOUR_APP_ID"
LOCAL_TEST_IMAGE = ""             # 可选：本地图片路径，留空则自动用最小文本测试上传
# ===========================================================

BASE_HOST = f"https://{ENDPOINT_LOCATION}-discoveryengine.googleapis.com"


def get_access_token() -> str:
    # 通过本地 gcloud 获取当前登录凭证的 Access Token
    cmd = "gcloud auth print-access-token"
    return subprocess.check_output(cmd, shell=True, text=True).strip()


def api_request(method: str, url: str, token: str, body=None, timeout: int = 120):
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "X-Goog-User-Project": PROJECT_ID,
    }
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def extract_model_reply_and_files(raw_bytes: bytes):
    chunks = json.loads(raw_bytes.decode("utf-8"))
    texts = []
    files = []
    session_name = None
    for chunk in chunks:
        if "sessionInfo" in chunk and chunk["sessionInfo"].get("session"):
            session_name = chunk["sessionInfo"]["session"]
        for reply in chunk.get("answer", {}).get("replies", []):
            content = reply.get("groundedContent", {}).get("content", {})
            if content.get("text") and not content.get("thought"):
                texts.append(content["text"])
            if content.get("file"):
                files.append(content["file"])
    return "".join(texts).strip(), files, session_name


def main():
    token = get_access_token()
    base_v1 = f"{BASE_HOST}/v1/projects/{PROJECT_ID}/locations/{LOCATION}/collections/default_collection/engines/{APP_ID}"
    base_v1alpha = f"{BASE_HOST}/v1alpha/projects/{PROJECT_ID}/locations/{LOCATION}/collections/default_collection/engines/{APP_ID}"

    print("[1/5] 测试 v1 创建 Session ...")
    st, raw = api_request("POST", f"{base_v1}/sessions", token, {"userPseudoId": "verify-script-01"})
    if st != 200:
        print(f"  失败 HTTP {st}: {raw.decode('utf-8', 'replace')}")
        return
    session_name = json.loads(raw.decode("utf-8"))["name"]
    session_id = session_name.split("/")[-1]
    print(f"  成功: session_id={session_id}")

    print("\n[2/5] 测试 v1 streamAssist 开启 imageGenerationSpec 生图 ...")
    gen_body = {
        "session": session_name,
        "query": {"text": "帮我生成一张放在极简木桌上的白色陶瓷咖啡杯照片"},
        "toolsSpec": {"imageGenerationSpec": {}},
    }
    st, raw = api_request("POST", f"{base_v1}/assistants/default_assistant:streamAssist", token, gen_body)
    if st != 200:
        print(f"  失败 HTTP {st}: {raw.decode('utf-8', 'replace')[:500]}")
        return
    text, files, _ = extract_model_reply_and_files(raw)
    print(f"  成功: 文本回复={text[:80]} | 生成文件={files}")

    gen_file_id = files[0]["fileId"] if files else None
    if gen_file_id:
        print("\n[3/5] 测试 v1 downloadFile 下载生成的图片 ...")
        dl_url = f"{base_v1}/sessions/{session_id}:downloadFile?fileId={gen_file_id}&alt=media"
        st, raw = api_request("GET", dl_url, token)
        if st == 200 and len(raw) > 0:
            out_path = "verified_generated_image.png"
            with open(out_path, "wb") as f:
                f.write(raw)
            print(f"  成功: 已保存 {out_path} ({len(raw)} bytes)")
        else:
            print(f"  异常 HTTP {st}, bytes={len(raw)}")

        print("\n[4/5] 对比测试 streamAssist 传入 fileIds (v1 vs v1alpha) ...")
        qa_body = {
            "session": session_name,
            "fileIds": [gen_file_id],
            "query": {"text": "请用一句话描述这张图片中的主要物体和背景材质。"},
        }
        st_v1, raw_v1 = api_request("POST", f"{base_v1}/assistants/default_assistant:streamAssist", token, qa_body)
        print(f"  - v1 传入 fileIds -> HTTP {st_v1}: {raw_v1.decode('utf-8', 'replace')[:180]}")

        st_a, raw_a = api_request("POST", f"{base_v1alpha}/assistants/default_assistant:streamAssist", token, qa_body)
        if st_a == 200:
            qa_text, _, _ = extract_model_reply_and_files(raw_a)
            print(f"  - v1alpha 传入 fileIds -> HTTP 200, 模型识图回复: {qa_text[:200]}")
        else:
            print(f"  - v1alpha 传入 fileIds -> HTTP {st_a}: {raw_a.decode('utf-8', 'replace')[:300]}")

    print("\n[5/5] 自检 addContextFile 外部上传接口是否对当前项目开放 ...")
    if LOCAL_TEST_IMAGE and os.path.exists(LOCAL_TEST_IMAGE):
        with open(LOCAL_TEST_IMAGE, "rb") as f:
            b64_content = base64.b64encode(f.read()).decode("ascii")
        upload_body = {
            "fileName": os.path.basename(LOCAL_TEST_IMAGE),
            "mimeType": "image/png" if LOCAL_TEST_IMAGE.lower().endswith(".png") else "image/jpeg",
            "fileContents": b64_content,
        }
    else:
        upload_body = {
            "fileName": "probe.txt",
            "mimeType": "text/plain",
            "fileContents": base64.b64encode(b"Gemini Enterprise upload probe").decode("ascii"),
        }

    for ver, base in [("v1", base_v1), ("v1alpha", base_v1alpha)]:
        st, raw = api_request("POST", f"{base}/sessions/{session_id}:addContextFile", token, upload_body)
        body_str = raw.decode("utf-8", "replace").strip()
        if st == 200:
            print(f"  - {ver} addContextFile -> HTTP 200 (已开放!): {body_str}")
        elif st == 404 and "Method not found" in body_str:
            print(f"  - {ver} addContextFile -> HTTP 404 Method not found (项目可能未开通该接口白名单)")
        else:
            print(f"  - {ver} addContextFile -> HTTP {st}: {body_str[:250]}")


if __name__ == "__main__":
    main()
```

运行方式：

```bash
python verify_stream_assist.py
```

---

## 五、常见问题与排查速查表

| 报错现象 / 坑点 | 根本原因 | 解决方案 |
| :--- | :--- | :--- |
| `400 Invalid JSON payload received. Unknown name "fileIds": Cannot find field.` | `v1` 和 `v1beta` 的 `StreamAssistRequest` 尚未发布 `fileIds` 字段 | 将第二步 `streamAssist` 的 URL 版本号改为 **`v1alpha`** |
| `404 {"error":{"code":404,"message":"Method not found.","status":"NOT_FOUND"}}` | 调用 `addContextFile` 时当前项目不在受限可见性白名单中（注意区别于拼写错误导致的 HTML 404） | 联系 Google Cloud 支持团队或客户经理，提供项目 ID 与项目编号申请开通 `AssistantService.AddContextFile` |
| 返回 `200` 但 `answer.state` 为 `SKIPPED`，原因为 `NON_ASSIST_SEEKING_QUERY_IGNORED` | 提问文本过短或无明确语义（如仅发 `"test"`），被助手过滤 | 使用完整的自然语言指令进行测试（如“请描述这张图片的内容”） |
| `addContextFile` 提示 Base64 解码失败或图片损坏 | `fileContents` 拼接了 Data URL 前缀（如 `data:image/jpeg;base64,`）或包含换行符 | 确保 `fileContents` 为单行纯 ASCII Base64 字符串 |
| 模型回答“未收到文件”或忽略传入的 `fileId` | `fileId` 强绑定创建/上传它时的 `session`，跨 Session 引用或传错 `fileId` 会失效 | 确认第二步请求体中的 `session` 与生成/上传该 `fileId` 的会话路径完全一致 |
| 跨域请求报资源不存在或路由异常 | 域名中的 `ENDPOINT_LOCATION`（如 `global`）与路径中的 `LOCATION`（如 `us`）不一致 | 保证域名前缀与路径中 `locations/{LOCATION}` 严格一致 |
| 个人账号本地调试报配额项目错误 | 缺少计费/配额项目上下文 | 所有请求统一携带 `-H "X-Goog-User-Project: ${PROJECT_ID}"` |

### 附：申请 `addContextFile` 白名单时的工单信息模板

若阶段 C 自检返回 JSON 格式的 `404 Method not found.`，研发可直接将以下信息提交给 Google Cloud Support 或对应架构师：

```text
申请事项：申请为 Gemini Enterprise 项目开通 Discovery Engine AssistantService.AddContextFile 接口白名单
项目 ID：<填写 PROJECT_ID>
项目编号：<填写 PROJECT_NUMBER，可通过 gcloud projects describe 获取>
应用所在区域：<global / us / eu>
应用 ID (Engine ID)：<填写 APP_ID>
复现现象：已验证同引擎下 v1 sessions.create、v1 streamAssist、v1alpha streamAssist(fileIds) 均返回 200，
但调用 v1 / v1beta / v1alpha 的 sessions/{SESSION_ID}:addContextFile 均返回 JSON 404 "Method not found."。
```

---

## 六、架构选型补充建议

如果在白名单审批期间需要立刻推进“外部参考图理解 / 参考图生图”的业务原型开发，可以按场景做如下区分：

- **需要企业内部数据检索 + 统一会话管理（Gemini Enterprise 核心能力）**：继续沿用本文的 `streamAssist` 方案，待 `addContextFile` 白名单开通后即可无缝衔接外部参考图上传。
- **纯多模态参考图理解、图生图或海报生成（不依赖企业搜索数据存储区）**：可直接调用 **Vertex AI Gemini / Imagen API**，支持在单次请求中直接内联 Base64 或传入 Cloud Storage (`gs://`) URI，无额外的会话上传步骤与白名单门槛。

---

## 七、官方参考文档索引

| 文档名称 | 重点内容 | 链接 |
| :--- | :--- | :--- |
| 获取来自 StreamAssist 的回答 | 多轮会话、`addContextFile` 上传及 `v1alpha` 传入 `fileIds` 完整示例 | [中文文档](https://docs.cloud.google.com/gemini/enterprise/docs/get-answers-from-streamassist?hl=zh-cn) / [英文文档](https://docs.cloud.google.com/gemini/enterprise/docs/get-answers-from-streamassist) |
| 向助理上传内容（`addContextFile` 指南） | `fileName`、`mimeType`、`fileContents` Base64 格式说明 | [中文文档](https://docs.cloud.google.com/gemini/enterprise/docs/upload-content?hl=zh-cn) / [英文文档](https://docs.cloud.google.com/gemini/enterprise/docs/upload-content) |
| StreamAssist REST API（`v1alpha`） | 包含 `fileIds` 与 `toolsSpec` 的完整请求定义 | [v1alpha 参考](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants/streamAssist) |
| StreamAssist REST API（`v1`） | 稳定版 `query`、`session`、`toolsSpec.imageGenerationSpec` 定义（不含 `fileIds`） | [v1 参考](https://docs.cloud.google.com/generative-ai-app-builder/docs/reference/rest/v1/projects.locations.collections.engines.assistants/streamAssist) |
| Sessions REST API（`v1` / `v1alpha`） | `sessions.create` 与 `sessions.addContextFile` 资源定义 | [v1 Sessions 参考](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1/projects.locations.collections.engines.sessions) / [v1alpha Sessions 参考](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.sessions) |
