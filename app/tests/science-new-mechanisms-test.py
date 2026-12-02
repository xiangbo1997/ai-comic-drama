import sys, math, unittest, hashlib
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'scripts/science-daily'))
import mechanisms as m
class Mechanisms(unittest.TestCase):
    def test_noise_is_pressure_sum_at_one_listening_point(self):
        for x in range(0,300,9):
            s=m.noise_state(x/30, .7)
            self.assertAlmostEqual(s['residual'],s['noise']+s['anti'])
            self.assertLessEqual(abs(s['residual']),.23)
            self.assertAlmostEqual(m.noise_state(x/30,.7,1)['residual'],0)
    def test_polarizer_projection_is_not_a_grid_or_wave_frequency_change(self):
        for angle in [0,30,45,60,90]:
            s=m.polarization_state(angle)
            self.assertAlmostEqual(s['intensity'],math.cos(math.radians(angle))**2)
            self.assertAlmostEqual(s['amplitude']**2,s['intensity'])
        self.assertAlmostEqual(m.polarization_state(90)['intensity'],0)
    def test_induction_responds_to_flux_change_not_static_field_strength(self):
        self.assertAlmostEqual(m.induction_state(0)['flux'],0)
        self.assertAlmostEqual(m.induction_state(0)['emf'],-1)
        self.assertAlmostEqual(m.induction_state(math.pi/2)['emf'],0)
        self.assertEqual(m.induction_state(1,static=True)['emf'],0)
    def test_every_implemented_view_renders_and_has_real_visual_changes(self):
        for kind,modes in m.MODES.items():
            imgs=[]
            for mode in modes:
                scene={'title':'一个具体的生活问题','narration':'观察图中的变化，再看它为什么发生。','diagram':{'kind':kind,'mode':mode,'message':'核心机制，实际可见'}}
                im=m.render_frame({'title':'生活物理','scenes':[]},scene,1.2,5,10)
                self.assertEqual(im.size,(720,1280));imgs.append(im.tobytes())
                later=m.render_frame({'title':'生活物理','scenes':[]},scene,2.7,5,10)
                if mode not in ['polar-limits','polar-recap','guess-shell','projection']:
                    self.assertNotEqual(hashlib.sha256(im.crop((30,330,690,1020)).tobytes()).hexdigest(),hashlib.sha256(later.crop((30,330,690,1020)).tobytes()).hexdigest(),mode)
            self.assertGreaterEqual(len(set(imgs)),5)  # 预测可沿用现象起态；核心解释须确有不同空间视图。
    def test_unknown_view_rejected_instead_of_fallback_cards(self):
        with self.assertRaises(ValueError):m.render_frame({}, {'diagram':{'kind':'noiseCancellation','mode':'invented'}},1,5,10)
if __name__=='__main__':unittest.main()
