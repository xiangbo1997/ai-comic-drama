"""验证今日三种专用图解走正常入口并正确区分物理状态。"""

import sys
from pathlib import Path
import unittest

from PIL import ImageChops

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "science-daily"))
from convection import Painter
from pixel_ear_balance import BALANCE_POINT, MODES, balance_state, ear_path, lcd_path
from render import frame


class SciencePixelEarBalanceTest(unittest.TestCase):
    def test_renderer_dispatch_covers_and_rejects_unrelated_mode(self):
        for kind, modes in MODES.items():
            scene = {"title": "生活问题", "diagram": {"kind": kind, "message": "定性图解"}}
            topic = {"coverHeadline": "生活问题", "object": "实验对象", "scenes": [scene]}
            for mode in modes:
                scene["diagram"]["mode"] = mode
                self.assertEqual(frame(topic, scene, 2, 5, 19).size, (720, 1280))
            self.assertEqual(frame(topic, scene, 0, 1, 19, cover=True).size, (720, 1280))
            scene["diagram"]["mode"] = "door-guess"
            with self.assertRaises(ValueError):
                frame(topic, scene, 2, 5, 19)

    def test_lcd_uses_same_axes_but_shows_different_output(self):
        low = Painter()
        high = Painter()
        lcd_path(low, 600, False)
        lcd_path(high, 600, True)
        self.assertEqual(low.im.getpixel((621, 585)), (226, 181, 98))
        self.assertEqual(high.im.getpixel((621, 585)), (21, 61, 62))
        for x in (172, 526):
            region = (x-23, 564, x+24, 610)
            self.assertIsNone(ImageChops.difference(low.im.crop(region), high.im.crop(region)).getbbox())

    def test_earbud_seal_closes_gap_and_keeps_residual_waves(self):
        gap = Painter()
        sealed = Painter()
        ear_path(gap, 600, False, 0, "有缝")
        ear_path(sealed, 600, True, 0, "贴合")
        self.assertEqual(sealed.im.getpixel((342, 557)), (30, 139, 129))
        self.assertEqual(gap.im.getpixel((342, 564)), (91, 166, 191))
        self.assertIn((131, 171, 176), sealed.im.crop((439, 580, 610, 620)).getdata())

    def test_balance_accounts_for_ruler_mass(self):
        self.assertEqual(balance_state(0), ((-1, 0, 3), 2))
        moments, net = balance_state(BALANCE_POINT)
        self.assertAlmostEqual(BALANCE_POINT, .4)
        self.assertAlmostEqual(net, 0)
        self.assertLess(moments[1], 0)
        self.assertLess(balance_state(.5)[1], 0)


if __name__ == "__main__":
    unittest.main()
