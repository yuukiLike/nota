from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, patch

from platformio.project.config import ProjectConfig

import flash


class BuildLayoutTest(unittest.TestCase):
    def test_both_built_boards_match_the_usb_writer(self):
        packages = Path(ProjectConfig.get_instance().get("platformio", "packages_dir"))
        boot = packages / "framework-arduinoespressif32/tools/partitions/boot_app0.bin"
        for board in ("atoms3", "atoms3r"):
            table = Path(".pio/build") / board / "partitions.bin"
            for address, file in [(0x8000, table), (0xE000, boot)]:
                data = file.read_bytes()
                self.assertEqual(sha256(data).hexdigest(), flash.LAYOUT[address, len(data)], file)


class UsbLayoutTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.image = Path(tmp.name) / "verified.bin"
        self.image.write_bytes(bytes(512))
        self.digest = sha256(self.image.read_bytes()).hexdigest()
        self.chip = MagicMock(CHIP_NAME="ESP32-S3", secure_download_mode=False)
        self.chip.__enter__.return_value = self.chip
        self.layout = {
            key: sha256(bytes(key[1])).hexdigest() for key in flash.LAYOUT
        }
        self.chip.read_flash.side_effect = lambda address, size: bytes(size)

    def run_update(self):
        with (
            patch.object(flash.esptool, "detect_chip", return_value=self.chip),
            patch.object(flash.esptool, "main") as self.write,
            patch.object(flash, "LAYOUT", self.layout),
        ):
            flash.flash("test-port", str(self.image), self.digest)

    def test_invalid_file_never_opens_port(self):
        with patch.object(flash.esptool, "detect_chip") as detect:
            for length in (0, 23, 0x330001):
                self.image.write_bytes(bytes(length))
                with self.assertRaisesRegex(SystemExit, "大小"):
                    flash.flash("test-port", str(self.image), self.digest)
            self.image.write_bytes(b"x" * 512)
            with self.assertRaisesRegex(SystemExit, "核验结果"):
                flash.flash("test-port", str(self.image), self.digest)
            detect.assert_not_called()

    def test_only_app0_on_the_same_handle(self):
        self.run_update()
        reads = [call.args for call in self.chip.read_flash.call_args_list]
        self.assertEqual(reads, [(0x8000, 0xC00), (0xE000, 0x2000)])
        self.assertEqual(self.chip.WRITE_FLASH_ATTEMPTS, 1)
        self.write.assert_called_once_with(
            ["--chip", "esp32s3", "--port", "test-port", "--no-stub", "write_flash", "0x10000", str(self.image)],
            esp=self.chip,
        )

    def test_incompatible_device_never_writes(self):
        for address in (0x8000, 0xE000):
            with self.subTest(address=address):
                self.chip.read_flash.side_effect = lambda addr, n: b"invalid" if addr == address else bytes(n)
                with self.assertRaisesRegex(SystemExit, "分区表"):
                    self.run_update()
                self.write.assert_not_called()
        for name, secure in [("ESP32", False), ("ESP32-S3", True)]:
            self.chip.CHIP_NAME = name
            self.chip.secure_download_mode = secure
            with self.assertRaisesRegex(SystemExit, "下载模式"):
                self.run_update()
            self.write.assert_not_called()
        self.assertEqual(self.chip.hard_reset.call_count, 4)
