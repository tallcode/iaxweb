# iaxweb

iaxweb 是面向 `iaxmon --nats` 的 Web 网关。它通过 Allmon3 获取节点和链路状态，通过 NATS 接收节点音频，并向浏览器提供实时状态和播放。

- **公开站**提供中继拓扑、地图、覆盖预测、实时监听和通联统计。
- **AI 值机员**可按节点启用，支持语音转写、呼号识别和公开 AI Spots。
- **管理后台**在启用持久化后提供录音回听、人工校对、标注、声纹识别和用户管理。

[快速开始](#快速开始) · [部署与升级](#部署与升级) · [AI 与记录管理](#ai-与记录管理) · [日常维护](#日常维护) · [开发与目录](#开发与目录)

## 快速开始

准备可访问的 Allmon3 和 NATS 服务，并让音频节点以 `iaxmon --nats` 发布。源码运行需要 Node.js 24 或更新版本，npm 版本以 `packageManager` 为准。使用发布镜像时，宿主机需要 Docker Compose 和部署配置。 [版本配置](package.json)

### 配置上游与节点

在仓库根目录创建配置和数据目录。已有 `.env` 时继续使用原文件。

```bash
mkdir -p config data
test -f .env || cp .env.example .env
```

在 `.env` 中填写实际服务地址和主题前缀。以下地址是示例，`NATS_SUBJECT_ROOT` 应与 iaxmon 一致。NATS 如需认证，可配置 `NATS_USERNAME` 与 `NATS_PASSWORD`，或配置 `NATS_TOKEN`。完整配置见 [.env.example](.env.example)。

```dotenv
NATS_SERVERS=nats://nats.example:4222
NATS_SUBJECT_ROOT=iaxmon.nodes
ALLMON3_BASE_URL=http://allmon.example/allmon3/
```

应用读取仓库根目录的 `.env`，进程环境变量优先。环境变量中的相对文件路径以仓库根目录为基准。修改环境变量或节点配置后，重启后端。

创建 `config/nodes.json`，将示例节点号和名称换成实际配置。节点号使用数字字符串，`TYPE` 可用 `HUB` 或 `REPEATER`。

```json
{
  "1000": {
    "NAME": "示例中心节点",
    "TYPE": "HUB",
    "AUDIO": true,
    "LINK": ["1001"]
  },
  "1001": {
    "NAME": "示例中继节点",
    "TYPE": "REPEATER",
    "MODE": ["FM", "C4FM"],
    "GB": "156330106",
    "LOCATION": { "lat": 30.25, "lon": 120.1 },
    "LINK": ["1000"]
  }
}
```

`config/nodes.json` 的顶层节点号是公开站的白名单。未配置的节点即使在线或被 `LINK` 引用也不会显示。拓扑只显示可见节点之间的连线。后端仍使用完整的 Allmon3 状态判断发射来源。公开 AI Spots 仅展示白名单内节点的记录，来源中继未配置时隐藏其节点号。

- 中继节点（`TYPE` 为 `REPEATER`）可设置 `"TEMPORARY": true`。临时中继在线时和普通中继显示一致，离线或尚未收到在线状态时，从拓扑、实时地图和顶部状态指示器中隐藏。省略或设为 `false` 时，离线仍保留灰色显示。
- `AUDIO: true` 开放该节点的网页实时收听。公开站在已开放收听的 HUB 卡片上显示播放按钮。首次播放需确认收听须知。确认在当前标签页会话内有效，刷新页面后仍然有效。浏览器禁用会话存储时，每次开始播放都需重新确认。
- `AI: true` 启用该节点的 AI 值机员，需填写对应的 [AI 配置](#ai-与记录管理)。两个开关独立，任意一项为 `true` 时，后端订阅该节点的音频。两项默认均为关闭。
- 地图优先使用 `LOCATION` 中的 WGS84 经纬度。省略 `LOCATION` 时，按 `GB` 使用县区内部中心。
- 左上角的中继状态圆点按 HUB 分组，组间用竖线分隔。HUB 和组内中继均按 `config/nodes.json` 顶层的书写顺序排列。分组取决于 `LINK` 中的直连关系，连接多个 HUB 的中继归入最先出现的 HUB，未关联 HUB 的中继单独排在最后。
- `/repeaters` 的静态列表只收录非临时中继，按 `config/nodes.json` 顶层的书写顺序排列。临时中继即使在线也不列入，页面顶部的状态指示器仍实时更新。
- `MODE` 填写中继支持的模式数组，例如 `["FM"]` 或 `["FM", "C4FM"]`。`/repeaters` 列表显示配置的模式，拓扑卡片用 F 表示 FM、C 表示 C4FM。

可在 `config/events.json` 中维护中继大事记。文件是 JSON 数组，每条包含 `date`（`YYYY-MM-DD`）和 `description`（中文事件说明）。`/repeaters` 会自动按日期从新到旧显示。缺少该文件或数组为空时，页面隐藏大事记。修改后重启后端生效。Docker 部署时将文件放在宿主机的 `config/` 目录。

### 网页收听验证

可选用阿里云验证码 2.0 保护网页音频。默认关闭，关闭时不加载阿里云脚本。启用步骤如下。

1. 在阿里云创建 [Web/H5 V3 无痕验证场景](https://help.aliyun.com/zh/captcha/captcha2-0/user-guide/scene-management)，配置弹出式二次验证。上线前确认场景使用正式策略。
2. 在部署目录的 `.env` 中设置 `ALIYUN_CAPTCHA_ENABLED=true`、`ALIYUN_CAPTCHA_REGION=cn`（新加坡实例用 `sgp`）、`ALIYUN_CAPTCHA_PREFIX` 和 `ALIYUN_CAPTCHA_SCENE_ID`。为服务端配置有[验签权限](https://help.aliyun.com/zh/captcha/captcha2-0/user-guide/server-access)的 RAM 凭据 `ALIYUN_CAPTCHA_ACCESS_KEY_ID` 和 `ALIYUN_CAPTCHA_ACCESS_KEY_SECRET`。切勿将密钥放入前端或提交到仓库。
3. 重启服务。使用 Compose 时重建容器以加载新环境变量。确保反向代理允许同源的 `GET /api/audio/captcha`、`POST /api/audio/authorize` 和原有的 WebSocket 连接。

管理员可在 `/admin/audio` 的「刷新状态」左侧切换「开启人机验证」。只有 `ALIYUN_CAPTCHA_ENABLED=true` 时开关可用，默认开启。关闭验证时，已连接的网页客户端保持原状。重新开启时，当前服务实例会断开所有 HUB 的网页收听连接，包括有效和无效连接。页面停止播放，用户需手动点击播放并通过验证。两种操作都不影响 AI 监听。设置只保存在内存中，服务重启后恢复环境变量的值。

拓扑页发现开放收听的节点后，按当前开关预加载[阿里云验证组件](https://help.aliyun.com/zh/captcha/captcha2-0/user-guide/new-architecture-for-web-and-h5-client-access)。首次确认收听须知后、后续每次手动开始收听或切换节点时，页面重新读取开关，开启时才触发验证。需要二次验证时按弹窗提示操作。仅接受服务端验签通过的 `T001`，限流自动放行、测试模式和验签服务不可用时均拒绝新收听。

验签通过后，服务端生成仅限目标节点的内存凭证，通过音频 WebSocket 的首条验证消息提交。凭证首次使用期限为 30 秒，同一时间只允许一个连接，异常断线后可在 60 秒内重连。正常关闭和管理员断开会注销凭证。多实例部署需将授权请求与音频连接路由到同一实例。

#### 在其他功能中复用验证码

共享包 `@iaxweb/captcha` 提供浏览器和服务端两个入口。每个功能可以指定自己的配置路径。下面以表单提交为例，路径仅用于示例。

```ts
import { createCaptcha } from '@iaxweb/captcha/browser'

const captcha = createCaptcha('/api/form/captcha')
captcha.warmup() // 可选，在页面就绪时预加载

async function submit(content: string, signal: AbortSignal) {
  const captchaVerifyParam = await captcha.challenge(signal)
  return fetch('/api/form', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content, captchaVerifyParam }),
    signal,
  })
}
```

公开站已引入 `@iaxweb/captcha/style.css`，组件自行创建挂载点。单页共享一个 SDK 实例环境，各场景须采用相同地域和身份标，同一时刻只允许一个验证弹窗。关闭弹窗会抛出 `AbortError`，明确停用验证时返回 `undefined`，其他失败应中止提交。

后端用 `@iaxweb/captcha/server` 的 `createCaptchaVerifier(config)` 创建验签服务，在启动时注入需要验证的路由。不同用途需要隔离时，分别配置场景 ID。通过 [HTTP 辅助函数](apps/backend/src/http/captcha.ts) 注册 `registerCaptchaSettingsRoute(app, '/api/form/captcha', () => captcha)`。回调在每次请求时读取当前验签服务，停用时返回 `undefined`。业务接口由服务端决定是否启用验证，启用时要求非空的 `captchaVerifyParam`，在写入数据前执行 `if (!await verifyCaptcha(reply, captcha, captchaVerifyParam)) return reply`。示例可参考[收听授权接口](apps/backend/src/http/audio-authorization.ts)。

### 通知公告

管理员可在 `/admin/notices` 新增、编辑和删除公告。公告数组保存在 `data/notices.json`，首次保存时自动创建文件。示例为一条不设结束时间的公告。

```json
[
  {
    "id": "a6ef96df-8c36-4ac7-a72c-1939ec456c41",
    "title": "在线收听说明",
    "enabled": true,
    "content": "点击拓扑图中 HUB 右侧的播放按钮即可收听，再次点击即可停止。",
    "startAt": "2026-12-14T09:00:00+08:00"
  }
]
```

- 后端为新增公告自动生成 UUID 作为 `id`，编辑和启停时保持不变。`title`、`content` 和 `startAt` 必填，正文支持换行。起止时间精确到分钟，保存为带时区的 ISO 8601 格式，秒数为 `00`。
- 省略 `endAt`、填写 `""` 或 `null` 均表示长期有效。指定结束时间时，`endAt` 必须晚于 `startAt`。
- `enabled` 默认为 `true`。在列表中点击「停用」可立即撤下公告，重新启用后仍按原定时间展示。
- 管理页使用北京时间。后端启动时加载文件，管理页保存成功后立即通过现有的 `/status` 连接推送有效公告，并按 `startAt` 和 `endAt` 定时展示和下架。后端不监听文件变更，手工修改文件需重启后端才能生效。
- 页头空间足够时显示最新公告标题，放不下完整标题时保留喇叭图标、“公告”和箭头。点击后按发布时间倒序显示全部有效公告。无效条目会跳过，缺少文件或没有有效公告时隐藏入口。

### 本地启动

首次开发先构建两套前端，因为后端在启动时会加载它们的 HTML。删除 `dist` 后也需要重建一次。

```bash
npm ci
npm run build
npm run dev
```

| 服务 | 默认地址 | 单独启动 |
| --- | --- | --- |
| 公开站 | `http://localhost:5173` | `npm run dev:public` |
| 管理后台 | `http://localhost:5174/admin/` | `npm run dev:admin` |
| 后端 | `http://localhost:3000` | `npm run dev:backend` |

开发时访问 Vite 地址可使用热更新。两套 Vite 服务的代理默认指向 `localhost:3000`。修改后端 `PORT` 时，需要同步调整对应的 Vite 代理。管理后台登录需要先[启用记录管理](#记录管理与账号)。

## 部署与升级

### Docker Compose

完成[上游和节点配置](#配置上游与节点)后，在部署目录运行以下命令。需要记录管理或声纹时，先准备对应的账号配置和模型文件。

```bash
docker compose pull iaxweb
docker compose up -d iaxweb
docker compose logs -f iaxweb
```

- 默认访问 `http://localhost:8059`，管理后台为 `/admin/`。Compose 将宿主机的 `8059` 映射到容器的 `3000`。
- `./config` 以只读方式挂载到 `/app/config`，`./data` 挂载到 `/app/data`。可在 `.env` 中设置 `PUID` 和 `PGID`，确保容器能读取配置并写入数据。
- `NATS_SERVERS` 和 `ALLMON3_BASE_URL` 须填写容器可达的地址。Docker Desktop 上的宿主机服务可通过 `host.docker.internal` 访问。
- 反向代理须为 `/status` 和 `/audio/<nodeId>` 支持 WebSocket Upgrade。使用 HTTPS 时，代理应转发 `X-Forwarded-Proto`。
- `GET /healthz` 用于存活检查。返回中的 `allmon3` 表示已经生成状态快照，`nats` 表示已配置的音频节点连接状态。判断上游是否正常时，也应查看节点状态和服务日志。
- `/sitemap.xml` 列出首页拓扑 `/`、地图 `/map`、统计 `/stats` 和联网中继列表 `/repeaters`，并由 `/robots.txt` 引用。默认从请求取得域名和协议。反向代理需保留公开域名的 `Host` 并传递实际的 `X-Forwarded-Proto`。有多个访问域名时，可用 `PUBLIC_SITE_URL` 固定站点地图和页面的规范网址。

镜像为 `ghcr.io/tallcode/iaxweb:latest`。推送到 `main` 后，发布流程会构建并推送 `latest` 和 `sha-<短 SHA>` 标签。私有镜像需要先运行 `docker login ghcr.io`。 [镜像发布工作流](.github/workflows/docker-publish.yml)

### 可选的静态资源 CDN

在部署目录的 `.env` 中设置 `PUBLIC_CDN_URL=https://cdn.example.com`。只填写 HTTP 或 HTTPS 源地址，不要附加 `/assets/`。留空或删除该变量时，前台继续从主站的 `/assets/` 加载资源。修改后运行 `docker compose up -d --force-recreate iaxweb`，无需重新构建镜像。

CDN 需保留 `/assets/` 路径回源，允许主站跨域读取资源（如返回 `Access-Control-Allow-Origin: *`），并支持 gzip 回源。只有前台 JS、CSS 和地图等静态资源使用 CDN。页面、API、WebSocket、音频和管理后台仍走主站。Vite 开发服务器继续使用本地资源。

<details>
<summary>从源码构建容器</summary>

```bash
docker build -t iaxweb:local .
docker run -d --name iaxweb \
  --env-file .env \
  --user "$(id -u):$(id -g)" \
  -p 8059:3000 \
  -v "$PWD/config:/app/config:ro" \
  -v "$PWD/data:/app/data" \
  iaxweb:local
```

</details>

### 不使用容器

在已完成配置的仓库根目录执行 `npm ci`、`npm run build` 和 `npm start`。后端默认监听 `3000`，同时提供公开站和管理后台。

### 更新已有实例

1. 保留宿主机的 `.env`、`config/` 和 `data/`。拉取镜像只会更新应用，部署配置和模型由宿主机管理。
2. 启用了 LLM 的实例应将 `examples/ai/schema.json` 同步到配置目录或 `AI_LLM_SCHEMA_FILE` 指定的位置。仍在使用旧 full 提示词的实例还需换成当前的 simple 提示词。
3. 已完成迁移的 SQLite 数据库可直接继续使用。历史录音、声纹、识别结果和人工标注会保留，旧 full 字段也仍保存在原表中。恢复尚未迁移的早期备份时，需先用支持旧库迁移的版本完成升级。
4. 镜像发布完成后拉取并重建容器。调整 Compose 资源限制时，也需将更新后的 `docker-compose.yml` 同步到部署主机。

## AI 与记录管理

### 语音转写和呼号识别

为需要识别的节点设置 `"AI": true`，并在 `.env` 配置 `AI_ASR_API_KEY`。`"AUDIO": false` 时，AI 仍可在后台识别，网页收听关闭。只需要转写时，设置 `AI_LLM_ENABLED=false`。

启用呼号识别时，另设 `AI_LLM_API_KEY`，并在实际运行环境准备 simple 提示词和 Schema。ASR 和 LLM 的端点与模型可分别配置。 [环境变量示例](.env.example)

```bash
cp examples/ai/simple/prompt.txt config/prompt.txt
cp examples/ai/schema.json config/schema.json
```

- 模型提取原文中的自报和字母解释法证据，由程序匹配最终呼号。后端启动时一起加载并校验提示词与 Schema。文件缺失、不可读或无效时跳过呼号解析，语音转写照常进行。更新这两个文件后重启后端。
- `AI_LLM_PUBLISH_SPOT=false` 会关闭公开 AI Spots 面板、实时发布和历史返回。该设置可与后台转写、记录和人工审核独立使用。
- 使用 Qwen 时默认发送 `enable_thinking: false`，DeepSeek 官方接口默认发送 `thinking.type=disabled`。其他兼容接口默认省略思考开关，可用 `AI_LLM_ENABLE_THINKING=true` 或 `false` 显式指定。
- 后端启动时从 `config/hotwords.json` 和 `config/background.txt` 读取 ASR 的热词与背景，也可通过 `AI_HOTWORDS_FILE` 和 `AI_BACKGROUND_FILE` 指定路径。至少有一个节点启用 AI 时，热词文件缺失、无法读取或内容无效都会使后端启动失败。无需热词时可填写 `{}`。背景文件缺失或无法读取时省略背景，语音转写照常进行。更新文件后重启后端。[背景示例](examples/ai/background.txt)

### 记录管理与账号

设置 `AI_PERSISTENCE_ENABLED=true`，开启 SQLite、WAV 录音保存、管理后台和公开通联统计。启用前先生成系统管理员密码哈希。

```bash
npm run hash-admin-password -- 'replace-with-your-password'
```

将哈希写入 `config/admin.json`，然后启动服务并访问 `/admin/`。修改系统管理员配置后需重启后端。

```json
{
  "users": [
    {
      "username": "admin",
      "passwordHash": "replace-with-generated-scrypt-hash"
    }
  ]
}
```

| 角色 | 权限 |
| --- | --- |
| `viewer` | 查看记录和呼号统计、回听录音 |
| `editor` | 拥有查看权限，可在记录页编辑未标注记录的转写和主叫呼号 |
| `admin` | 查看、编辑、标注和删除记录，手动声纹识别，管理用户和音频 |

记录页面显示来源中继，保留历史被叫呼号和“已编辑”筛选。接口仍允许编辑者修改未标注记录的被叫呼号，管理员也可以修改已标注记录。

`/admin/callsigns` 从查询时刻按上海时间回溯三个月，按有效主叫呼号汇总。非空的人工呼号优先于自动识别结果，统计和公开 Spot 都排除空呼号及 `N0CALL`。

管理员可以在 `/admin/audio` 暂停和恢复 HUB 节点的网页收听或 AI 识别。只有 `config/nodes.json` 中设为 `true` 的开关才能临时调整。两项都关闭时，后端停止订阅该节点的音频。后端重启后，开关恢复为配置文件里的值。

点击某个 HUB 的「断开客户端」会一次性结束当前服务实例上该 HUB 的所有网页收听。页面停止播放并释放音频资源，不会自动重连。用户可以立即手动重新收听。此操作保留网页收听开关，AI 识别和其他 HUB 的连接不受影响。

「客户端管理」按网页音频连接展示 IP、有效性、收听时长和节点。列表每分钟刷新一次，浏览器根据服务端返回的时长在本地每秒更新计时。点击行内的「断开」只结束该次连接。相同 IP 的其他连接不受影响。只有管理员可以查看和操作，列表不包含 AI。

启用收听验证后，通过 WebSocket 挑战但未提供有效凭证的连接标记为「无效」。这类连接同样计入公开收听人数，接收状态和控制消息，支持单独或按 HUB 断开，服务端只跳过音频帧。有效性仅在管理端展示。关闭收听验证时，正常完成挑战的连接均为「有效」。

客户端 IP 依次取自 `X-Real-IP`、`X-Forwarded-For` 最后一项和直连地址。IP 仅用于显示，断开操作按连接编号执行。

### 声纹识别

手动声纹识别和自动声纹补证均需要启用持久化，并在宿主机准备 ERes2NetV2 模型。

```bash
npm run download:speaker-model
```

默认模型路径为 `config/models/3dspeaker_speech_eres2netv2_sv_zh-cn_16k-common.onnx`，约 71.4 MB。自定义存放位置使用 `AI_SPEAKER_MODEL_FILE`。容器通过只读的 `config/` 挂载读取模型，更新镜像后可继续使用原文件。

| 用法 | 行为 |
| --- | --- |
| 后台手动识别 | 管理员可用一条录音查找候选呼号，参考库使用已标注录音 |
| 自动特征补证 | 设置 `AI_LLM_STAGE2_ENABLED=true`，同时启用 LLM 和持久化。程序在质量检查通过后并行提取特征，支持来源最多等待 20 秒，不增加 LLM 调用 |

部署识别流程更新时，同时更新挂载目录中的 `config/prompt.txt` 和 `config/schema.json`；仓库的 `examples/ai/` 提供配套版本。旧格式 schema 不会启动 LLM。使用 LLM 自报确认的结果记为阶段 1，仅由特征替代空自报完成确认的结果记为阶段 2。

同版本的有效声纹可复用。声纹以独立进程运行，使用 2 个 CPU 推理线程，一次处理一条最长 60 秒的完整录音。处理一分钟录音建议宿主机至少有 4 GiB 内存。仓库的 Compose 配置将应用限制在 1.5 核、2.5 GiB 内存并禁用 Swap。

<details>
<summary>匹配与诊断细节</summary>

- 声纹表使用 192 维、768 字节的向量。查询排除当前录音，并从同版本的有效已标注录音中选择参考。逐条相似度须大于 0.80。
- 每个候选呼号最多取最近 16 条参考。接口返回合成相似度 `referenceSimilarity` 及参考条数 `referenceRecordCount`。达到 5 条参考时尝试分组，组内最低相似度为 0.72，分组条数须严格大于参考总数的 20%。
- `speaker-recognition` 接口的 `measurements` 以毫秒记录各阶段耗时，未执行或未测得的阶段为 `null`。`totalMs` 涵盖排队和查询，`processTotalMs` 只涵盖计算子进程阶段。
- 实际提取超时为 60 秒，排队最多 4 项，排队时长另计。进程 RSS 上限为 2 GiB，可用内存不足时进一步降低。进程空闲 5 分钟或任务结束后 RSS 达到约 1 GiB 时回收。运行中的任务超时、取消或异常时，等旧进程退出后再继续。

</details>

## 日常维护

### 数据目录和备份

| 默认路径 | 用途 |
| --- | --- |
| `data/ai.sqlite` | 识别、人工标注和声纹 |
| `data/rec/` | WAV 录音，按采集时间的 UTC 日期存放 |
| `data/notices.json` | 通知公告 |
| `data/users.json`、`data/sessions.json` | 后台用户及登录会话 |
| `data/stats/speech-activity.json` | 公开通联统计缓存，按北京时间聚合，访问时刷新 |
| `data/embedding-backfill/` | 声纹补算清单、进度和备份 |
| `data/coverage/` | 可选地图覆盖预测图层 |

删除记录时，后端先把 WAV 移到录音根目录下的 `.pending-deletions/`，数据库提交成功后再清理文件。日期目录和暂存目录需要位于同一文件系统。服务意外退出后，下次启动会核对数据库，恢复未完成删除的录音或清理已删除记录的残留文件。备份录音时请包含这个隐藏目录，并与对应的数据库一起恢复。

在装有 `sqlite3` 的宿主机执行以下命令，可在服务运行时备份 `data/ai.sqlite`。备份默认输出到 `data/backups/`，第二个参数可指定输出目录。脚本以传入目录下的 `ai.sqlite` 为源，录音和部署配置需单独备份。

```bash
./scripts/backup-sqlite.sh ./data
```

### 备份数据库和录音到 OSS

在宿主机安装 Bash、`sqlite3`、`zstd` 和 [ossutil 2.x](https://help.aliyun.com/zh/oss/developer-reference/ossutil-overview/)。运行脚本的账号需已配置杭州地域（`cn-hangzhou`）和访问 `br5ai` 的凭据，可列举目标前缀、检查对象并上传私有文件。脚本直接使用 ossutil 配置，无需把密钥写入项目。

```bash
./scripts/backup-oss.sh ./data
```

可单独复制 `scripts/backup-oss.sh` 到服务器运行，只需指定数据目录。脚本按以下顺序执行。

1. 用 `sqlite3` 创建 `ai.sqlite` 在线快照并检查完整性，用 Zstandard 压缩并校验后上传至 `oss://br5ai/backup/sqlite/ai-<UTC 时间戳>.sqlite.zst`。快照和压缩包只存放在本次创建的临时目录中，数据库备份步骤结束时自动清理，原库和以前的备份不受影响。请为 `TMPDIR`（默认 `/tmp`）预留快照和压缩包所需的空间。
2. 使用 [ossutil sync](https://help.aliyun.com/zh/oss/developer-reference/sync-synchronize-local-files-to-oss) 全量扫描 `rec/`，按相对路径同步至 `oss://br5ai/backup/rec/`，包含 `.pending-deletions/`。目标路径已存在就跳过，即使内容不同也不覆盖。不删除本地录音或 OSS 中的历史文件。

录音默认并发 32，可用 `OSS_REC_JOBS=64 ./scripts/backup-oss.sh ./data` 调整。进度条按文件数计算，已处理数包括已上传和已跳过的文件。任一步骤失败时脚本返回非零退出码，录音批量传输的错误报告位于数据目录下的 `ossutil_output/`。重新运行会创建新的数据库快照，并跳过已上传的录音。

### 补算已标注录音的声纹

```bash
npm run backfill:speaker -- --dry-run
npm run backfill:speaker
npm run backfill:speaker -- --help
```

试跑会保存候选清单，正式执行前会备份数据库并保存进度。默认补算已标注且声纹缺失或版本过旧的记录，当前版本已有有效声纹和在线待处理任务继续保留。中断后运行相同命令即可续跑，支持 `--limit`、`--delay-ms` 和重试选项。质量门禁调整后，已保存的质量结论继续保留。手动识别时可重新检查 `rejected`、`unknown` 和 `skip` 的录音。

容器部署使用 `docker compose exec iaxweb npm run backfill:speaker -- --dry-run` 试跑，去掉 `-- --dry-run` 即可执行补算。

### 更新地图覆盖预测

目前地图支持四个图层，从 `data/coverage/` 按需加载。原有仿真半径均为 300 km。

| 中继 | 频率 | 功率 | 天线离地高度 |
| --- | --- | --- | --- |
| BR5AI | 145.4 MHz | 25 W | 400 m |
| BR5BB | 145.48 MHz | 10 W | 526 m |
| BR5AF | 145.52 MHz | 25 W | 100 m |
| BR5AO | 145.22 MHz | 25 W | 70 m |

从站点弹窗导出 GeoJSON，再在宿主机打包。脚本保留 dBm 阈值、颜色和多边形孔洞，压缩后的文件保存到 `data/coverage/<呼号>.geojson.gz`。建议保留原始导出文件。 [Meshtastic Site Planner](https://site.meshtastic.org/)

```bash
node scripts/pack-coverage.mjs BR5AI /path/to/coverage.geojson
```

覆盖图层使用固定地址 `/assets/coverage/<呼号>.geojson`，文件名不带哈希。后端直接读取 `data/coverage/` 中的 gzip 文件并返回 `Content-Encoding: gzip`，文件无需提交到 Git，也不打包进前端产物。

浙江底图和覆盖图层的 CDN 缓存均为 1 年。前台用 Cache Storage（`iaxweb-map-v1`）按完整 URL 保存成功解析的 GeoJSON，浙江底图缓存 30 天，覆盖图层缓存 7 天。每个文件的本地副本用 `X-Cached-At` 记录写入时间（毫秒时间戳），命中时不续期，计时不受 CDN 的 `Age` 影响。

本地副本过期或 Cache Storage 不可用时，浏览器按 HTTP 缓存策略加载（`max-age=604800`，支持 ETag 校验）。

CDN 回源获取覆盖图层时需在 `Accept-Encoding` 中接受 gzip。更新已有覆盖图层后无需重新构建，手动清理 CDN 上对应的 URL（如 `/assets/coverage/BR5AI.geojson`）即可。浏览器仍可能使用旧缓存，最长 7 天。新增地图开关时需更新[前端呼号列表](apps/public/src/pages/MapPage.vue#L20)并重新构建。

## 开发与目录

| 路径 | 职责 |
| --- | --- |
| `apps/backend/` | Fastify HTTP 与 WebSocket、上游网关、AI 识别和 SQLite 持久化 |
| `apps/backend/src/ai/` | 语音转写和识别流程，`callsign/` 处理呼号，`speaker/` 处理声纹，`quality/` 评估音质 |
| `apps/public/` | Vue / Vite 公开站、拓扑、地图、实时播放和统计 |
| `apps/admin/` | Vue / Vite 管理后台 |
| `packages/contracts/` | 前后端共享类型和接口 Schema，`@iaxweb/contracts/node` 提供节点配置解析和中继目录渲染 |
| `packages/audio-protocol/` | 公开站和后端共享的实时音频帧解析与 PCMU 解码 |
| `packages/captcha/` | 阿里云无痕验证的浏览器组件、弹窗样式和服务端验签 |
| `examples/ai/`、`scripts/` | AI 示例配置、备份和维护工具 |
| `config/`、`data/` | 部署配置与运行数据，随宿主机管理 |

```bash
npm run lint
npm run typecheck
npm run build
```

构建产物位于 `apps/public/dist` 和 `apps/admin/dist`。本地检查约定见 [AGENTS.md](AGENTS.md)。

| 调试命令 | 用途 |
| --- | --- |
| `npm run phonetic-corrector-test -- "待检查的文本"` | 查看音素纠错结果 |
| `npm run llm-parse-test -- "待检查的文本"` | 使用已配置的模型接口调试呼号提取 |

## 许可证

本项目采用 GNU GPL v2 或后续版本（GPL-2.0-or-later）。第三方组件及数据保留各自的许可证。 [LICENSE](LICENSE)
