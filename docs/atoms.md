# 把 AtomS3 或 AtomS3R 接到 Nota

[AtomS3](https://docs.m5stack.com/en/core/AtomS3) 和 [AtomS3R](https://docs.m5stack.com/en/core/AtomS3R) 的标准主机都有屏下按键，均未配板载麦克风。本版用 USB 传按键和状态，**由 Mac 的麦克风收音**。固件不联网，不接收原话、音频、配对码或服务密钥。[Atom VoiceS3R](https://docs.m5stack.com/en/core/Atom_VoiceS3R)、外接音频底座和脱离电脑录音需要独立适配。

## 先试一次

- `pnpm smoke` 在隔离环境运行，适合刚拉下工程时自测。
- 想实际看到账号里多一条记录，先在项目根目录运行 `pnpm dev:voice`（或 `pnpm dev` 手填原话）。另开终端执行 `pnpm bridge --sample`，按下面第 2 步配对虚拟设备并确认。使用随附的合成录音，无需串口和麦克风，成功提交占用当日 1 次额度。
- 只检查 USB 协议和升级逻辑可运行 `pnpm exec tsx --test tests/serial.test.ts`。测试使用模拟串口，不访问真机。

## 第一次拿到设备

1. 用 **USB-C 数据线** 连接电脑。执行 `pnpm bridge --list` 找到串口。已装 Nota 固件时，用 `pnpm firmware info /dev/cu.usbmodem1101` 检查板型、版本和标识末六位，端口名换成刚才看到的值。裸板或原厂固件先按下节安装。录音需要 macOS、FFmpeg 和终端的麦克风权限。可用 `brew install ffmpeg` 安装。
2. 打开[本机 Nota](http://127.0.0.1:3000)，确认当前账号，在「账户设置 → 设备与声纹 → 连接 ATOM」取得 12 位一次性配对码。运行 `pnpm bridge`，按提示核对板型和屏幕上的标识末六位，然后在终端输入配对码。配对码 5 分钟失效。多块板子时用 `pnpm bridge --port /dev/cu.usbmodem1101` 选择。
3. 屏幕出现 **Ready** 后按住屏幕，看到 **REC** 再说话，最多 10 秒。松手回到终端。开启[本机转写](asr.md)时，松手后录音会在这台电脑上试转写。核对终端文字后输入 y 采用，或输入更正后的整句。回车留空可丢弃。未开转写时补充原话，外部转写时先确认上传。**Saved** 表示请求已提交，处理结果请在网页核对。创建待办仍需本人确认。
4. 用 Ctrl+C 停止桥接。下次运行 `pnpm bridge` 即可。凭据保存在本机 `.nota/bridge/`，勿复制给别人。换账号或转交设备时，先从原账号解除绑定，再用新账号生成配对码并运行 `pnpm bridge --pair`。请用独立密码账号处理个人数据，演示账号只用于样本体验。

## 首装、升级与回退

先关掉桥接和串口监视器。项目依赖用 `pnpm install --frozen-lockfile` 安装，固件工具使用 [uv](https://docs.astral.sh/uv/getting-started/installation/) 的 `uvx` 调用 PlatformIO Core 6.1.18，也支持已安装的 `pio`。首次构建会下载工具链，需预留约 3 GB 磁盘空间。下方以 **AtomS3R** 举例，AtomS3 请将变量设为 `atoms3`。

```sh
BOARD=atoms3r
PORT=/dev/cu.usbmodem1101
pnpm firmware build "$BOARD"
pnpm firmware install "$BOARD" "$PORT"
```

**上述命令只构建和预检。** 如果已有 Nota 握手，板型不一致会阻止写入。原厂固件和下载模式无法通过 Nota 握手识别板型。[USB 标识 303a:1001 也用于其他乐鑫设备](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/esptool/advanced-options.html)。先断开无关设备，核对实物型号、串口和已有数据备份。写入会覆盖原有固件，工具不会自动备份原厂程序。

```sh
# 仅首次安装或救援时执行
pnpm firmware install "$BOARD" "$PORT" --confirm
pnpm firmware verify "$BOARD" "$PORT"
```

日常升级在可信的新版项目目录执行以下命令。**升级时先让板子正常运行**，以便读取原版本。预检后再次核对目标版本。写入期间不要断电。

```sh
pnpm firmware info "$PORT"
pnpm firmware upgrade "$BOARD" "$PORT"
pnpm firmware upgrade "$BOARD" "$PORT" --confirm
```

- 同版本直接核验，升级拒绝降级。写入前会再次核对标识、板型和原版本，写入后检查重启握手、目标版本以及原有标识。标识存在设备的 NVS 中，在沿用相同分区表的常规升级中保留。升级到不同版本时，桥接程序会提示重新配对以更新版本信息。整片擦除后需要重新绑定，并在网页解除旧标识。
- 要回退，进入可信的旧版源码目录并安装对应依赖。先执行 `pnpm firmware rollback "$BOARD" "$PORT"`。确认目标版本更早、分区表及数据兼容后，追加 `--confirm`。首次发布没有历史版本可退，请留存已验证版本。
- 若中途断电或无法启动，按住侧面复位键直至内部绿灯亮起后松开，进入下载模式。重新用 `pnpm bridge --list` 查端口，按首装步骤写回已验证版本。若写入后没有自动重启，短按复位键，重新列出串口再运行 `verify`。屏幕显示 **Board?** 时请重新核对型号。
- 固件版本由 [version.h](../firmware/src/version.h) 定义，发布新版本时递增。构建输出 `firmware/.pio/build/<board>/firmware.bin` 和 SHA-256，应用二进制依赖同批次的分区表和引导程序。请通过项目命令整套写入。摘要供核对构建产物，不能证明发布者身份。当前为本地有线开发流程，未启用签名 OTA、安全启动或自动回滚。

## 常见问题

- **查不到设备**　先排查仅充电线、扩展坞、串口占用。若原有固件使用其他 USB 模式，进入下载模式后重试。
- **没有声音**　检查终端的麦克风权限。用 `ffmpeg -f avfoundation -list_devices true -i ""` 查看音频设备编号，列出设备后 FFmpeg 报输入错误属于预期。默认使用音频设备 0，其他输入可在 `.env.local` 设置 `NOTA_MIC_INDEX=1` 后重启桥接。
- **长时间显示 Linking 或 Check PC**　查看终端提示，确认配对码有效、服务已启动且串口未被占用。设备心跳中断后重启桥接。

## 维护协议

串口使用 115200 波特率，ASCII 行按 LF 分隔。主机发送 `NOTA/1 hello <16 位随机十六进制串>`，板子回复 `NOTA/1 info <原随机串> <板型> <版本> <32 位设备标识>`。握手仅过滤旧消息，设备标识只供本机匹配，均不能抵抗主动串口仿冒。请只连接可信 USB 设备，保留提交前的人工确认。

主机完成配对后发送 `NOTA/1 idle` 才能启用按键。板子以 `NOTA/1 down`、`NOTA/1 up` 传递按下和释放，主机回传 `recording`、`sending`、`saved`、`error` 等状态，均带同一前缀。每 2 秒交换一次 `ping`、`pong`，约 8 秒失联就停止接收按键。按键和显示使用 [M5Unified](https://docs.m5stack.com/en/arduino/m5atoms3r/button)。
