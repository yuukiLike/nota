# 固件版本与在线升级

## 版本归属

| 对象 | 唯一依据 | 升级约束 |
| --- | --- | --- |
| 服务、网页、工作台 | Git 提交、`.node-version`、`packageManager` 和 `pnpm-lock.yaml` | 冻结安装，构建一次，整包发布。回退须兼容已迁移数据库 |
| iOS / Android | `apps/mobile/app.json` 的版本与发行构建号 | 原生依赖变更走签名安装包，商店发行前补齐构建号与签名 |
| 固件 | [version.h](../firmware/src/version.h) 的三段数字版本 | 每个版本、板型只允许一个镜像摘要。已发布的版本禁止覆盖 |
| USB 协议与存储 | `NOTA/1` 与 `nota-usb-app0-v1` | 协议、启动槽或分区变化需单独迁移，不走本通道 |

升级依赖时按模块提交清单和锁文件，审查传递依赖变化，复跑 `pnpm check`、`pnpm build:mobile` 和 `pnpm firmware build`。进入 `firmware/` 执行 `uv run --locked python -m unittest test_flash` 校验实际分区、启动选择和断线保护。固件使用 [uv.lock](../firmware/uv.lock) 与 [PlatformIO 固定配置](../firmware/platformio.ini)。相同版本在不同目录重新构建时，二进制摘要可能变化。发布必须归档验收过的原始镜像。

## 当前通道 · 电脑联网，USB 写入

1. 在发布提交里递增固件版本。用经过验证的起始版本生成两种板型的包。以下示例只适用于目标版本高于 1.0.0 的发布。

   ```sh
   OUT="$(mktemp -d)"
   pnpm firmware bundle atoms3 1.0.0 "$OUT"
   pnpm firmware bundle atoms3r 1.0.0 "$OUT"
   ```

2. 每份清单绑定板型、起始版本、目标版本、布局、镜像大小、SHA-256 和 30 天有效期。用独立签名环境审核并签名清单原始字节。在有 OpenSSL 3 和发行私钥的离线环境执行，私钥不得进入仓库、发布目录或客户端。

   ```sh
   for board in atoms3 atoms3r; do
     openssl pkeyutl -sign -rawin -inkey "$SIGNING_KEY" \
       -in "$OUT/$board.json" -out "$OUT/$board.json.sig"
   done
   ```

3. 归档 Git 提交、构建环境、签名清单和两份原始镜像。先将带摘要的镜像放入测试目录，再一起切换清单和签名。内测与正式通道分别配置 HTTPS 目录和独立公钥。正式发布复用通过验收的镜像。过期续签只更新清单，旧设备按匹配的起始版本逐级升级。
4. 用户按[接入指南](../docs/atoms.md#在线获取更新)预检。固件源只接收板型，不接收设备标识。确认码绑定设备与清单。下载经过限时、限量、验签和摘要校验，再次握手后，读取板上分区表和启动选择数据。仅允许匹配 [Arduino 默认 8 MB 布局](https://github.com/espressif/arduino-esp32/blob/2.0.16/tools/partitions/default_8MB.csv) 与原始 app0 启动选择的设备。写后校验设备标识和目标版本，重启桥接向账号服务上报。标识、板型和协议兼容时可复用有效凭据。
5. 发现异常先撤下清单并停止扩大发布。可启动设备按兼容旧版源码执行 `rollback`，无法握手则 USB 救援。撤下清单不能吊销已缓存的有效签名，密钥泄露时停止通道并通过独立渠道更换公钥。

## 上线门槛

- [ ] 在 AtomS3、AtomS3R 各用备份过的测试板走完首装、升级、复核、配对、按键录音和手动回退。核对 NVS 标识及原账号数据。
- [ ] 试验错误镜像、旧清单、换板、下载中断、写入断电、启动失败和 USB 救援。未恢复握手前不得记录升级成功。
- [ ] 补充独立的离线回退命令，核对归档签名、板型、布局和数据兼容性，显式确认后写入已验收的历史镜像。当前 `rollback` 仍从旧版源码构建。
- [ ] 正式分发前建立版本与摘要的不可变发布记录、公钥轮换和撤销机制，逐批放量。首批失败即暂停。

## 后续 · 设备直连 OTA

先验证引导程序支持回滚，再引入联网配置与设备侧验签。按 [ESP-IDF 的 OTA 与回滚机制](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/system/ota.html) 写入非活动槽，保留当前可启动版本。断点续传绑定同一镜像摘要。首次启动自检板型、存储、按键和通信，全部通过才确认新版本，超时或重启失败时由引导程序回退。新固件确认前禁止不可逆的数据迁移。旧版 USB 通道识别到启动槽变化即停止。
