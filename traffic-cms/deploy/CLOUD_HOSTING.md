# 微信云托管部署（同袍会 · test-sever · 自定义域名）

## 临时公网（自定义域名 DNS 未就绪时）

```text
https://test-sever-316843-10-1492159324.sh.run.tcloudbase.com
运营台：…/qmyx/
探活：…/ping   （应含 dialect=mysql）
```

控制台环境变量请暂写：

- `PUBLIC_BASE_URL=https://test-sever-316843-10-1492159324.sh.run.tcloudbase.com`
- `WX_PAY_NOTIFY_URL=https://test-sever-316843-10-1492159324.sh.run.tcloudbase.com/api/traffic/v1/pay/wx/notify`

**小程序 UI（Banner 位置、金币大小）不在云托管镜像里**，在 `全民优享` 工程；改完需微信开发者工具重新编译上传。云托管只跑 `traffic-cms` 后端 + 运营台静态页。

---

## 结论（先看）

| 问题 | 答案 |
|---|---|
| 能不能用「域名下面某个地址」访问？ | **能。** 这是 **URL 路径**，不是 COS/服务器上的文件夹。 |
| 自定义域名怎么挂？ | **1 个自定义域名只能绑定 1 个服务**。绑到 `test-sever` 后，该域名全部流量进本容器。 |
| 根域名 `linyitech.cloud` 现在怎样？ | DNS 仍是 **A → 43.136.114.251（VPS）**，根站是 **赛轨**；`/qmyx/` 是 VPS 上另一套 Express。**还没真正进云托管。** |
| 推荐做法 | 绑定子域 **`qmyx.linyitech.cloud` → `test-sever`**，根域留给赛轨。 |

绑定成功后可用地址：

| 用途 | URL |
|---|---|
| 运营台 | `https://qmyx.linyitech.cloud/qmyx/` |
| API | `https://qmyx.linyitech.cloud/api/traffic/v1/...` |
| 探活 | `https://qmyx.linyitech.cloud/ping` |
| 支付回调 | `https://qmyx.linyitech.cloud/api/traffic/v1/pay/wx/notify` |
| 根路径 | `https://qmyx.linyitech.cloud/` → 302 到 `/qmyx/` |

小程序业务请求继续走 `wx.cloud.callContainer`（不依赖自定义域名）；自定义域名给 **运营台 / 支付回调 / HTTPS 回退** 用。

若坚持把 **`linyitech.cloud` 整域**绑到 `test-sever`：路径同样可用，但 **赛轨官网会被顶掉**（根路径变成运营台跳转）。不推荐。

---

## 目标环境

| 项 | 值 |
|---|---|
| Git | `YeahZac/TravelandClothes` · `main` |
| 云托管服务 | `test-sever` |
| 环境 ID | `prod-d7gnz9s0j20275c05` |
| 数据库 | `travel_clothes`（CynosDB，新表与旧文旅表共存） |
| COS | `7072-prod-d7gnz9s0j20275c05-1492159324` · 前缀 `qmyx/` |
| 自定义域名（推荐） | `qmyx.linyitech.cloud` |

---

## A. 代码推到最新 main

```bash
git push origin main
```

云托管控制台 → 服务 `test-sever` → 用该仓库 Dockerfile **重新部署**（覆盖旧版本）。  
确认 **实例副本最小值 = 1**（`minNum`/`minReplicas`）。

> 若最小值是 **0**，闲置约半小时后容器会缩到 0：下一次打开运营台/小程序地址才会冷启，体感就是「只有打开地址服务才启动」。这不是 Node 懒监听，必须在控制台改回 **1**。

---

## B. 自定义域名落地（必须做 DNS，否则永远打到 VPS）

### B1. 控制台绑定

1. 微信云托管 → **服务管理** → `test-sever` → **自定义域名** → 绑定  
2. 域名填：`qmyx.linyitech.cloud`（推荐）  
3. HTTPS：上传已备案域名的 **nginx 格式**证书 + 私钥  
4. 确认关联服务是 **`test-sever`**（不是 `linyi-online`）  
5. 绑定后列表会出现 **CNAME 目标**（形如 `xxx.wxcloudrun.com` / `xxx.tcloudbase.com`）——**照抄**

若你已误绑根域 `linyitech.cloud`：解绑后改绑 `qmyx.linyitech.cloud`，避免赛轨被覆盖。

### B2. DNS（DNSPod / 腾讯云 DNS）

当前根域：

```text
linyitech.cloud  A  43.136.114.251   ← VPS，保留给赛轨
```

新增（或修改）子域：

```text
主机记录: qmyx
记录类型: CNAME
记录值:   <控制台返回的 CNAME>
```

**不要**把根域 A 记录改成云托管，除非你确定放弃根站赛轨。

生效后自检：

```bash
dig +short qmyx.linyitech.cloud CNAME
# 应看到云托管 CNAME，而不是 43.136.114.251

curl -sI https://qmyx.linyitech.cloud/ping
curl -s  https://qmyx.linyitech.cloud/api/traffic/v1/pay/wx/status
# 浏览器打开 https://qmyx.linyitech.cloud/qmyx/
```

### B3. 云托管环境变量（控制台注入真实值）

`${...}` 占位 **不会**自动展开，支付回调必须写死完整 URL：

| 变量 | 建议值 |
|---|---|
| `PUBLIC_BASE_URL` | `https://qmyx.linyitech.cloud` |
| `WX_PAY_NOTIFY_URL` | `https://qmyx.linyitech.cloud/api/traffic/v1/pay/wx/notify` |
| `DB_PASSWORD` | CynosDB root 密码 |
| `WX_SECRET` | 小程序 AppSecret |
| `WX_OPEN_WEB_APPID` / `WX_OPEN_WEB_SECRET` | gala-admin PC 扫码登录（开放平台网站应用） |
| `WX_OA_APPID` / `WX_OA_SECRET` | gala-admin 微信内网页授权（服务号） |
| `WX_WEB_OAUTH_REDIRECT` | 如 `https://yx.linyio.com/api/gala/v1/auth/wx/callback` |
| `COS_MODE` | 生产必须 `tencent` |
| `COS_BUCKET` | 如 `7072-prod-d7gnz9s0j20275c05-1492159324`（控制台「对象存储 → 存储配置」） |
| `COS_REGION` | 云托管桶常用 `ap-shanghai` |
| `COS_PUBLIC_BASE` / `COS_CDN_HOST` | `https://7072-....tcb.qcloud.la` |
| **云托管对象存储（推荐，免 COS_SECRET）** | ① 云调用 → 打开 **开放接口服务** ② 微信令牌权限增加 `/_/cos/getauth` 与 `/_/cos/metaid/encode` ③ **重新构建发布**一版服务。代码会请求 `http://api.weixin.qq.com/_/cos/getauth` 拿临时密钥 |
| `COS_SECRET_ID` / `COS_SECRET_KEY` | 仅本地/兜底；云托管桶上永久密钥常 Access Denied，**可不配** |
| `COS_USE_WX_GETAUTH` | 默认 `1`（tencent 模式）；设 `0` 可强制只用环境变量密钥 |

若 getauth 未开通或仍 Access Denied，上传会 **回落 MySQL `media_blob`**；读图走 `/media/file`（已加超时，避免挂死）。

自检：`curl -s https://<域名>/ping` 看 `data.cos`：成功时应 `credSource=WX_GETAUTH`、`hasSessionToken=true`、`lastGetauthError` 为空。
| `WX_API_V3_KEY` / `WX_MCH_SERIAL_NO` | 商户平台 |
| `WX_MCH_KEY_PEM` / `WX_MCH_CERT_PEM` | **KEY 必须是 `apiclient_key.pem`（含 `PRIVATE KEY`）**，不要贴成 `apiclient_cert.pem`；PEM 全文，换行可用 `\n`；变量名勿尾随空格。云托管若把换行压成空格，服务端会自动重排 base64；仍失败时用 `/api/traffic/v1/pay/wx/status` 看 `keyOk`/`keyBodyLen`（正常约 1600+） |
| **`WX_PAY_PUBLIC_KEY_ID` + `WX_PAY_PUBLIC_KEY_PEM`** | **新商户必配（成对）**。见下方「回调验签正确配置」。 |

改完环境变量后 **滚动重启 / 重新部署** 一次才生效。

微信商户平台把「支付回调 URL」配成与 `WX_PAY_NOTIFY_URL` 完全一致（当前生产应为 `https://yx.linyio.com/api/traffic/v1/pay/wx/notify`）。

**支付回调验签**：优先识别 `Wechatpay-Serial: PUB_KEY_ID_*` 用公钥验签；否则拉平台证书。仅平台证书、新号无证书时必须配公钥，否则支付成功也无法入账。

#### 回调验签正确配置（解决「已付款但仍提示 / 订单 unpaid」）

日志出现 `回调验签失败` + `notify verify via public key … pemOk=true` 时，说明 **PEM 能解析但不是签名用的那把公钥**（贴错文件 / 截断 / 与 ID 不成对）。

1. 打开 [微信支付商户平台](https://pay.weixin.qq.com) → **账户中心 → API 安全 → 微信支付公钥**  
2. 下载当前启用的 **`pub_key.pem`**（`-----BEGIN PUBLIC KEY-----`），**不要**用 `apiclient_cert.pem` / 商户私钥  
3. 云托管环境变量成对填写后重启：

| 变量 | 正确值 |
|---|---|
| `WX_PAY_PUBLIC_KEY_ID` | 与回调头 `Wechatpay-Serial` **完全一致**（例：`PUB_KEY_ID_0111180076582026110600182128002006`） |
| `WX_PAY_PUBLIC_KEY_PEM` | 上述 `pub_key.pem` **全文**（可 `\n` 表示换行；勿截断） |
| `WX_PAY_NOTIFY_URL` | 与商户平台「支付回调 URL」一致 |

自检：`curl -s https://yx.linyio.com/api/traffic/v1/pay/wx/status` 应见 `verifyMode=wx_pay_public_key`、`payPublicKeyId` 与上表一致、`payPublicKeyPemLen`≈450+。  
代码已支持收银台后 **主动查单** `POST /pay/wx/confirm`（不依赖回调验签），仍应把公钥配正确，否则微信会反复重试回调。

---

## C. 数据库与 COS

启动时自动执行 `sql/schema.mysql.sql`，在 `travel_clothes` 建全民优享表  
（`user_account` / `product` / `redeem_order` …）。**不删**旧文旅表。

COS 对象建议统一前缀 `qmyx/`，与 `COS_PUBLIC_BASE` 拼公开 URL。

---

## D. 小程序

`全民优享`：`wx.cloud.callContainer`，`env=prod-d7gnz9s0j20275c05`，`X-WX-SERVICE: test-sever`。  
小程序后台开通云托管并关联该环境。HTTPS 回退基址见 `src/api/request.js` 的 `CMS_BASE`。

---

## E. 关掉 VPS 双跑（切完 DNS 再做）

`qmyx.linyitech.cloud` 已稳定指向云托管、运营台与支付回调验证通过后：

1. VPS Nginx **去掉** `/qmyx/`、`/api/traffic/` 反代（或整站停掉 :3100 上的旧 traffic-cms）  
2. 根域 `linyitech.cloud` 继续只跑赛轨  
3. 勿再把支付回调指回 `https://linyitech.cloud/...`（除非你真的把根域绑到了云托管）

---

## F. 验收清单

```text
GET  https://qmyx.linyitech.cloud/ping
GET  https://qmyx.linyitech.cloud/api/traffic/v1/pay/wx/status
GET  https://qmyx.linyitech.cloud/api/traffic/v1/catalog
打开 https://qmyx.linyitech.cloud/qmyx/          → 运营台
打开 https://linyitech.cloud/                   → 仍是赛轨
小程序任务/商城/下单                             → callContainer 通
微信支付一笔测试单                               → 商户平台收到 notify
```
