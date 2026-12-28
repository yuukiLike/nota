# 把便签连到手机

`apps/mobile` 是 Expo SDK 58 + React Native 客户端。首测推荐 iOS 模拟器或 Android USB，不用买域名、录音、接硬件或申请模型密钥。开发体验用与 SDK 58 匹配的 Expo Go。

## 首次连接

1. 在工程根目录运行 `pnpm install --frozen-lockfile`、`pnpm dev`，电脑打开 [Nota](http://127.0.0.1:3000) 确认当前账号。无密码的演示账号只用合成样本。个人数据请先在 `.env.local` 配置 `NOTA_USERS` 并重启。
2. 按下表准备设备。另开终端运行 `pnpm mobile`，开发服务器二维码只用来打开应用。按 `i` 打开 iOS 模拟器，按 `a` 打开 Android。真机连接同一可信 Wi-Fi 后可扫码。iPhone 真机使用 Expo Go 时，按 [Expo 指引](https://docs.expo.dev/get-started/start-developing/) 让 CLI 和手机登录同一 Expo 账号。
3. 电脑点击头像 → 设备与声纹 → 连接手机。手机填写下表中的服务地址，核对主机，输入 12 位一次性配对码，点「连接手机」。大小写不限，可粘贴带空格或短横线的配对码。5 分钟内有效，重新生成会作废旧码。请保持电脑账号登录直到完成配对。
4. 在手机核对账号和处理模型。点「试用录音样本」→「提交」，等处理完成后回听「买电池」，核对无误再点「原话无误」→「确认创建」。切到「待办」勾选，回到电脑刷新，检查两端一致。默认离线规则下整个流程使用 1 次额度。

| 设备 | 手机里的服务地址 | 准备工作 |
| --- | --- | --- |
| Mac 上的 iOS 模拟器 | `http://127.0.0.1:3000` | 安装 Xcode 和 iOS 模拟器运行时 |
| Android 模拟器或 USB 真机 | `http://127.0.0.1:3000` | [启用 USB 调试](https://reactnative.dev/docs/running-on-device)，用 `adb devices` 确认设备，再执行 `adb reverse tcp:3000 tcp:3000` |
| iPhone 真机或无线 Android | 例如 `https://nota.example.com` | 先配置下文的独立 HTTPS 入口 |

自定义 `NOTA_PORT` 时，同步修改本机地址和 USB 端口转发。测试后可用 `adb reverse --remove tcp:3000` 移除转发，关闭 USB 调试。手机无法直接访问电脑的环回地址，应用也会拒绝局域网明文 HTTP。Expo 开发服务器和 Nota API 用不同端口，应用里填 Nota API 地址。

## 用手机说一句

1. 先征得录音涉及人员的同意。点「录音」时才请求麦克风权限，看到倒计时再说话。拒绝授权后仍然可以打字。
2. 点「停止录音」将音频附在草稿中，最长 9 秒。点「取消录音」或在录音时离开前台会中断并丢弃本段。已经停止的录音可点「移除录音」，草稿文本仍保留。
3. 按[本机中文转写指南](asr.md)在电脑上启用转写后，在手机点「刷新」。录音后原话留空，可点「试转写」把录音发到配对的 Nota 电脑。此操作不扣次数，不创建便签，结果会填入原话框。提交前请核对人名、数字和「不要」等否定词，直接改字即可。已填写原话时不会覆盖文本。外部转写模式下无此按钮。
4. 核对处理模型后点「提交」，把录音和原话发送到 Nota，创建便签。没开转写时需手动填入原话。若原话留空，电脑会使用当前配置的本机或外部转写服务。收到结果后可回听、核对并确认待办。

客户端通过 [Expo Audio 的 useAudioStream](https://docs.expo.dev/versions/latest/sdk/audio/#useaudiostreamoptions) 获取 PCM，在内存中按硬件实际采样率转为 16 kHz 单声道 PCM16 WAV。此流程不写本地录音文件，不开启后台录音，无需额外转码服务。

## 在可信网络部署手机入口

在运行 Nota 的电脑上配置独立账号、自己的域名和手机信任的 TLS 证书。建议限制入口只能从可信网络或 VPN 访问。按 [环境示例](../.env.example) 配好 `NOTA_USERS`，再将以下内容写入 `.env.local` 并重启。地址只填 HTTPS 源，不带路径、查询参数或末尾斜线。

```dotenv
NOTA_MOBILE_ORIGIN=https://nota.example.com
NOTA_MOBILE_PORT=3003
```

将示例域名替换为自己的域名。下面的 Caddyfile 让同机 Caddy 终止 TLS 并保留原始 Host。DNS、证书和访问限制由部署方配置，参见 [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) 和 [反向代理请求头](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)。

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

仅转发到独立环回端口。保留请求头，让 Nota 拒绝带 Cookie、Origin 或错误 Host 的请求。不得代理 Web、Lab、数据库或 Expo 开发端口。不要在代理记录授权头、配对码、请求体或录音。验证配置后，无凭据请求 `GET /api/device` 应返回 401，`GET /api/config` 应由上例代理返回 404。

## 隐私与断开

- 手机只保存服务地址、账号名和独立设备凭据，使用 [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/)。服务端默认 30 天到期。手机无需电脑密码、供应商密钥或声纹。勿把这些值写入 Expo 环境变量。
- 可提交文字、录音及合成样本，查看引用、回听录音、核对原话、确认或放弃提议、勾选待办。历史录音仅在主动点播后加载。硬件和声纹设置在电脑端进行。
- 网络断开后保持原稿重试，会沿用本次请求编号。草稿和提交编号仅存在内存，重启应用后请先刷新确认结果，避免重复提交。
- 点「断开连接」撤销手机凭据并清除本机保存的连接。手机遗失、离线退出或卸载前，请在电脑「设备与声纹」撤销对应连接。iOS 钥匙串可能跨卸载保留数据。服务端拒绝失效凭据时手机回到配对页。
- 真实数据请在受信任的正式构建中使用。开发模式的调试器可能看到网络流量和应用状态。

## 最小构建验证

从工程根目录执行 `pnpm exec tsx --test tests/mobile.test.ts`，用分块样本验证 WAV 字节、采样率回退、录音上限和异常输入。再执行 `pnpm --filter @nota/mobile typecheck` 和 `pnpm build:mobile`。后者向 `apps/mobile/dist` 导出两平台的 Metro 资源包，不生成已签名安装包。发行前还需设置自有应用标识、签名，在真机验证配对、首次麦克风授权与拒绝、录音中断、回听、网络中断重试和撤销。
