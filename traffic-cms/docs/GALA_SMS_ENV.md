# 年会抽奖 · 腾讯云短信与部署说明

## 入口

### 与后端同域（当前默认可直接用）

后端域名若为 `https://yx.linyio.com`：

| 端 | 地址 |
|----|------|
| 主办方后台 | `https://yx.linyio.com/gala-admin/` |
| PC 大屏 | `https://yx.linyio.com/gala-screen/?code=场次码&token=控场token`（后台点「打开大屏」会带上） |
| 小程序签到 | 扫大屏二维码 → `pages/gala/checkin`（scene=`g`+场次码） |

本地：`http://127.0.0.1:3100/gala-admin/` 、`http://127.0.0.1:3100/gala-screen/?code=XXXX`

### 与后端域名分开（推荐年会对外展示）

1. 给 PC 页单独域名，例如 `https://gala.你的域名.com`（只托管静态页，或反代 `/gala-admin`、`/gala-screen`）。
2. API 仍走业务域，例如 `https://yx.linyio.com`。
3. 打开主办方页时带上 API 源：

```text
https://gala.你的域名.com/gala-admin/?api=https://yx.linyio.com
```

大屏会自动带上同一 `api` 参数。页面已 `cors()`，跨域调用 `/api/gala/v1` 可用。

静态资源也可从本仓库拷贝：

- `traffic-cms/public/gala-admin/`
- `traffic-cms/public/gala-screen/`

挂到任意静态站 / OSS / 另一台 Nginx 即可，不必和云托管 API 同域。

## 环境变量（勿提交 Git）

在云托管 / 本地 `.env` 配置：

```bash
# 腾讯云短信（主办方手机号登录）
SMS_SECRET_ID=AKIDxxxx
SMS_SECRET_KEY=xxxx
SMS_SDK_APP_ID=1400xxxxxx
SMS_SIGN_NAME=你的签名
SMS_TEMPLATE_ID=1234567
SMS_REGION=ap-guangzhou

# 可选
SMS_DEV_CODE=888888
GALA_HOST_TTL_DAYS=30

# —— 微信网页登录（gala-admin；勿与小程序 WX_APPID 混用）——
# 开放平台「网站应用」：PC 扫码 QRConnect
WX_OPEN_WEB_APPID=
WX_OPEN_WEB_SECRET=
# 服务号：微信内网页授权 snsapi_userinfo
WX_OA_APPID=
WX_OA_SECRET=
# 回调完整 URL（须与开放平台/公众号后台授权回调域一致）
WX_WEB_OAUTH_REDIRECT=https://yx.linyio.com/api/gala/v1/auth/wx/callback
# 若未设 WX_WEB_OAUTH_REDIRECT，会回退为 PUBLIC_BASE_URL + /api/gala/v1/auth/wx/callback
```

### 腾讯云控制台你需要准备

1. **访问管理 CAM**：创建子账号，授予 `QcloudSMSFullAccess`（或更细的短信发送权限），拿到 `SecretId` / `SecretKey`。
2. **短信 SmsSdkAppId**：短信控制台 → 应用管理 → SdkAppId。
3. **短信签名**：国内短信签名（建议与主体「海川」一致），审核通过后填 `SMS_SIGN_NAME`。
4. **验证码模板**：内容建议  
   `您的验证码是{1}，{2}分钟内有效。如非本人操作请忽略。`  
   审核通过后填模板 ID 到 `SMS_TEMPLATE_ID`。

未配置短信时：服务日志会打印验证码，可用 `888888`（或 `SMS_DEV_CODE`）登录联调。

### 微信网页登录你需要准备

1. **开放平台 → 网站应用**：授权回调域仅填域名（如 `yx.linyio.com`）；应用审核通过后填 `WX_OPEN_WEB_APPID` / `WX_OPEN_WEB_SECRET`。
2. **公众号 → 网页授权**：授权回调域名同业务域；填 `WX_OA_APPID` / `WX_OA_SECRET`。
3. 建议小程序、网站应用、公众号绑在**同一开放平台账号**，以便用 **unionid** 合并主办账号。
4. 回调 path 固定：`/api/gala/v1/auth/wx/callback`（成功后 302 回 `/gala-admin/?host_token=...`）。
5. 缺 AppID/回调时，`/auth/wx/start` 会返回明确错误，不静默失败。可用 `GET /api/gala/v1/auth/wx/status` 检查配置是否就绪。

**当前默认仅微信登录**：`gala-admin` 前端已隐藏短信入口；接口默认关闭短信（设 `GALA_SMS_LOGIN_ENABLED=1` 后才开放 `/auth/sms/*` 与绑手机）。微信首次登录无手机号不阻断控场。运营台「用户与履约 → B端抽奖用户」可查看主办账号与场次活跃。

## API 前缀

`/api/gala/v1/*`（与能量用户 token 隔离，主办方用短信 / 微信会话 token）。

## 主题规则

- 场次奖项数 ≤5：PC 抽奖/结果用科技蓝
- 场次奖项数 >5：用深色金喜报
- 签到上墙固定红金灯笼 + 弹幕飘屏
