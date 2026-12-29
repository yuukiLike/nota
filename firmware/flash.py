"""USB writer for the signed app image accepted by the Nota CLI."""

from hashlib import sha256
from pathlib import Path
import sys

import esptool


# Arduino ESP32 2.0.16: gen_esp32part.py default_8MB.csv, then boot_app0.bin.
# Do not read NVS or accept a custom layout, a different active slot or secure mode.
LAYOUT = {
    (0x8000, 0xC00): "1d9cca96de0fe07ad7fc0648b9878ddecd9ce565e38b589ad20fea698ed4c80c",
    (0xE000, 0x2000): "f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0",
}


def flash(port, image, digest):
    path = Path(image)
    if not 24 <= path.stat().st_size <= 0x330000:
        raise SystemExit("镜像大小不符合 app0 范围")
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise SystemExit("临时镜像与核验结果不符")

    with esptool.detect_chip(port, connect_attempts=1) as chip:
        try:
            if chip.CHIP_NAME != "ESP32-S3" or chip.secure_download_mode:
                raise SystemExit("芯片或下载模式不兼容，已停止写入")
            chip.flash_spi_attach(0)
            for (address, size), digest in LAYOUT.items():
                if sha256(chip.read_flash(address, size)).hexdigest() != digest:
                    raise SystemExit("分区表或启动槽与 Nota USB 版不符，已停止写入")
        except BaseException:
            chip.hard_reset()
            raise

        # Use this exact ROM handle. A stub creates a new loader, and a write
        # retry would reconnect by port name without verifying the device again.
        chip.WRITE_FLASH_ATTEMPTS = 1
        esptool.main(
            ["--chip", "esp32s3", "--port", port, "--no-stub", "write_flash", "0x10000", image],
            esp=chip,
        )


if __name__ == "__main__":
    if len(sys.argv) != 5 or sys.argv[1] != "--confirmed-app":
        raise SystemExit("请通过 pnpm firmware update 预检和确认")
    flash(*sys.argv[2:])
