# 手机连接 Nota

使用与 Expo SDK 58 匹配的 Expo Go 和合成样本体验。真实数据请使用[独立账号](security.md)和可信正式构建。

## 首次连接

1. 在项目根目录运行 `pnpm dev`，打开[本机 Nota](http://127.0.0.1:3000) 登录。按设备选好下方地址，另开终端运行 `pnpm mobile`。
2. 按 `i` 打开 iOS 模拟器，按 `a` 打开 Android。无线真机连接同一可信 Wi-Fi，扫码打开应用。iPhone 真机需按 [Expo 指引](https://docs.expo.dev/get-started/start-developing/) 登录同一账号。
3. 电脑点「设备与声纹 → 连接手机」，保持登录。手机填 **Nota 服务地址**，核对主机后输入 12 位一次性配对码。5 分钟内有效，重新生成会作废旧码。
4. 核对账号和模型，点「试用录音样本 → 提交」，用 1 次额度。回听「买电池」，点「原话无误 → 确认创建」，勾选待办后刷新电脑页面核对。

- **iOS 模拟器**　安装 Xcode 和模拟器运行时，填 `http://127.0.0.1:3000`，端口跟随 `NOTA_PORT`。
- **Android 模拟器或 USB 真机**　[启用 USB 调试](https://reactnative.dev/docs/running-on-device)，运行 `adb devices` 和 `adb reverse tcp:3000 tcp:3000`，填同一地址。结束后执行 `adb reverse --remove tcp:3000` 并关闭调试。
- **无线真机**　用下方 HTTPS 地址。应用拒绝局域网明文 HTTP。

## 用手机说一句

征得同意后点「录音」，看到倒计时再说，最长 9 秒。停止后录音附在草稿中，录制中取消或切后台会丢弃。拒绝麦克风权限仍可打字。

电脑启用[本机转写](models.md#录音转写)后，手机刷新并留空原话，点「试转写」发给配对电脑，免费校对后再提交。关闭转写时手填原话。外部转写模式下，留空提交会上传录音给转写服务。

## 对话、待办和 iPhone 提醒

- 打开「历史」，按客户、订单或地点搜索本人对话，也可加载更早的结果。直接搜索不扣额度。
- 「明天要去吉林卖西红柿，需要买机票」会拟建购票待办。点「确认创建」后进入待办，不会实际订票。
- 「合伙人晚上 10 点开会」会按上海时间拟定当天 22:00 的个人提醒。仅支持今天、明天和后天的单次提醒。时间已过、缺失或有歧义时，请重新提交完整事项和时间。
- 核对日期和内容后在 iPhone 上点「确认提醒」，允许通知。若已在网页确认，打开手机待办点「在本机开启提醒」。看到「已安排本机通知」才表示本机完成排期。拒绝授权后可打开系统设置并重试。通知内容可能出现在锁屏。

排期后由 iOS 本机触发，不向合伙人发消息。手机勾选完成或解绑时清理待发提醒。电脑上完成或撤销设备后，手机需联网刷新才能清理，本机离线时仍可能响起。Android 仅保存服务端记录。

## 在可信网络部署手机入口

使用独立账号、可信证书和自己的域名，限制为可信网络或 VPN。按[环境示例](../.env.example)配置 `NOTA_USERS`，将下列设置写入 `.env.local` 后重启。源地址不含路径或尾斜线。

```dotenv
NOTA_MOBILE_ORIGIN=https://nota.example.com
NOTA_MOBILE_PORT=3003
```

同机 [Caddy](https://caddyserver.com/docs/automatic-https) 保留原始 Host，仅转发以下手机接口。两处域名需一致。

```caddyfile
nota.example.com {
    @mobile path /api/pair /api/device /api/state /api/examples/* /api/nota/*
    handle @mobile {
        reverse_proxy 127.0.0.1:3003
    }
    handle {
        respond 404
    }
}
```

勿公开 Web、Lab、数据库或 Expo 端口，勿记录授权头、配对码和请求体。无凭据访问 `/api/device` 应返回 401，`/api/config` 应返回 404。

## 隐私与断开

- 断网保留原稿重试会复用请求编号。重启应用会丢失编号，先刷新查看结果。
- 手机凭据存于 SecureStore，默认 30 天到期。「断开连接」可撤销凭据。遗失、离线退出或卸载前，在电脑「设备与声纹」解除连接。勿把密码或密钥写入客户端。

## 最小构建验证

运行 `pnpm exec tsx --test tests/mobile.test.ts`、`pnpm --filter @nota/mobile typecheck` 和 `pnpm build:mobile`。最后一步仅导出两平台资源到 `apps/mobile/dist`。
