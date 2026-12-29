# 用 AtomS3 或 AtomS3R 录音

标准版 [AtomS3](https://docs.m5stack.com/en/core/AtomS3) 和 [AtomS3R](https://docs.m5stack.com/en/core/AtomS3R) 都没有板载麦克风。按键和状态走 USB，**由 Mac 收音**。目前不支持独立录音、VoiceS3R 或外接音频底座。

## 先试一次

- `pnpm smoke` 在临时库模拟配对和提交，不占账号额度。用 `pnpm exec tsx --test tests/serial.test.ts` 测试串口和升级逻辑。
- 网页体验用 `pnpm dev`，另开终端运行 `pnpm bridge --sample`。在「设备与声纹 → 连接 ATOM」取码，输入终端即可配对虚拟设备。提交样本占 1 次额度。

## 第一次拿到设备

1. 用 USB-C 数据线连接可信设备，运行 `pnpm bridge --list` 查串口。原厂板先按下节安装固件。Mac 需安装 FFmpeg（`brew install ffmpeg`）并允许终端使用麦克风。
2. 启动 `pnpm dev:voice`（手填原话用 `pnpm dev`），登录[本机 Nota](http://127.0.0.1:3000) 的[独立账号](security.md)。点「设备与声纹 → 连接 ATOM」。另开终端运行 `pnpm bridge`，核对板型和标识末六位，5 分钟内输入 12 位配对码。多板用 `--port /dev/cu.usbmodem1101` 指定实际串口。
3. **Ready** 时按住屏幕，见 **REC** 说话，松手结束，最长 10 秒。核对[本机转写](models.md#录音转写)后输入 `y` 或更正后的整句，空回车丢弃。外部转写需确认上传。**Saved** 仅表示已提交，回网页核对原话和待办。
4. Ctrl+C 停止桥接。凭据存于 `.nota/bridge/`，勿分享。更换账号先解绑，再用 `pnpm bridge --pair` 配对。

## 同一账号连接多台设备

每块板单独生成配对码，再从「设备与声纹」改名为「仓库」「货车」等。同一台 Mac 上每个串口各开一个终端运行 `pnpm bridge --port <串口>`。同时录音时注意它们可能共用同一个麦克风。

板上的标识用于匹配首次激活记录，服务端凭据决定访问权限。重新连接时核对标识、板型和凭据，按分钟上报版本与最近连接时间。凭据过期后原账号可重新配对。转让需先解绑，旧记录归原账号，新账号只继承该板的首次激活时间。

**异地接入**　不同地点的 Mac 可通过独立 HTTPS 域名连接同一台 Nota 服务。先在服务端设置[独立账号](security.md)，在 `.env.local` 设置 `NOTA_BRIDGE_ORIGIN=https://atom.example.com`，替换为实际域名，与手机入口分开。重启后只将这个域名反向代理到 `127.0.0.1:3004`（`NOTA_BRIDGE_PORT`），保留原 Host。不要公开网页、Lab 或数据库端口，不记录授权头、配对码和录音。

在远端 Mac 的 `.env.local` 单独设置 `NOTA_BRIDGE_URL=https://atom.example.com`，核对终端显示的地址后再输入配对码。远端试转写会把录音传给该服务器。远端 Mac 无需复制账号密码或服务端配置。

**断网补传**　默认不在桥接端保存待发录音。需要时用 `pnpm bridge --queue` 启动。启动时须联网验证。只暂存确认提交的内容，每个连接最多 10 条。网络或服务故障后，桥接会在心跳或下次以同样参数启动时，按原编号重试。服务端收到后按账号计费，重复提交只计一次。

补传文件在 `.nota/bridge/outbox/` 中加密保存。更换凭据、账号、设备、服务地址或处理模式后不能沿用。上海时间跨日或满 24 小时后不补传，过期文件在下次访问队列时清理。凭据和队列同在本机，请保护整个目录。被服务拒绝的请求（如额度已满）不会自动补传，请查看终端提示。

## 首装、升级与回退

先停桥接和串口监视器，断开无关设备。**写入会覆盖固件，不会自动备份。** 原厂或下载模式无法自动识别板型，务必核对实物、端口并备份原固件和数据。安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)（CI 使用 0.9.30），首次构建预留约 3 GB。工具按 [uv.lock](../firmware/uv.lock) 和 [平台配置](../firmware/platformio.ini) 安装，锁文件与声明不符时停止。

```sh
BOARD=atoms3r                  # AtomS3 用 atoms3
PORT=/dev/cu.usbmodem1101      # 换成实际串口
pnpm firmware build "$BOARD"
pnpm firmware install "$BOARD" "$PORT"   # 仅首装或救援时预检
```

- **升级**　保持设备正常运行，先执行 `pnpm firmware info "$PORT"`，再用新版源码执行 `pnpm firmware upgrade "$BOARD" "$PORT"`。
- **回退**　在可信旧版目录安装对应依赖，确认版本更早且分区和数据兼容，执行 `pnpm firmware rollback "$BOARD" "$PORT"`。

以上命令不写入。核对版本后在相应命令末尾加 `--confirm`，写入期间勿断电。重启后用 `pnpm firmware verify "$BOARD" "$PORT"` 核验。标识、板型和协议兼容且凭据有效时，重启桥接即可同步新版本。整片擦除导致标识变化时需解绑旧标识并重新配对。

## 在线获取更新

适用于使用 Nota 标准分区、从 USB 安装的设备。电脑联网下载，设备保持 USB 连接。当前没有默认生产发布源，未配置时不会联网。请先停用桥接，备份并保持供电。

在 `.env.local` 中配置 `NOTA_FIRMWARE_URL`（HTTPS 静态目录，不重定向）和 `NOTA_FIRMWARE_PUBLIC_KEY`（通过独立可信渠道取得的 Ed25519 PEM 公钥文件路径）。网页「设备与声纹 → 检查固件更新」使用服务端配置核对所选板型和当前版本。写入仍在连接 USB 的电脑上执行，需在该电脑配置同一可信源。

```sh
pnpm firmware check "$BOARD"           # 查看已签名发布的适用版本、目标版本和有效期
pnpm firmware update "$BOARD" "$PORT"  # 仅读取版本并预检
```

核对设备标识与版本后，在第二条命令后追加 `--confirm <预检码>` 才会下载并写入应用。换板、清单变化或版本不符时需重新预检。只写应用分区，重启后自动回读版本和设备标识。若串口变化，在新端口重新执行不带 `--confirm` 的 `update` 并核对标识。`verify` 只核对本地源码版本。若写入中断，请按下节 USB 救援，当前不支持断电自动回退。发布和验收见[固件版本与升级](../plan/firmware.md)。

## 常见问题

- **查不到设备或显示 Board?**　检查数据线、串口占用和型号。无法启动时按住侧面复位键至绿灯亮后松开，重新查端口，用首装步骤写回可信版本。未自动重启时短按复位键再核验。
- **没有声音**　检查终端权限，用 `ffmpeg -f avfoundation -list_devices true -i ""` 查音频编号，在 `.env.local` 设置 `NOTA_MIC_INDEX` 后重启桥接。
- **Linking 或 Check PC**　检查终端提示、服务和配对码，失联后重启桥接。串口握手只用于匹配设备，详见[桥接协议](../apps/bridge/serial.ts)和[固件](../firmware/src/main.cpp)。
