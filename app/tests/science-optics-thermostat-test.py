import sys, math, unittest, hashlib
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'scripts/science-daily'))
import optics_thermostat as m
class OpticsThermostat(unittest.TestCase):
    def test_moire_is_actual_overlap_and_translation_moves_envelope(self):
        a,b=m.mesh_layers(0,angle=6,size=360)
        combined=m.mesh_overlap(0,angle=6,size=360)
        from PIL import ImageChops
        self.assertEqual(combined.tobytes(),ImageChops.multiply(a,b).tobytes())
        self.assertNotEqual(combined.tobytes(),m.mesh_overlap(2,angle=6,size=360).tobytes())
        self.assertGreater(max(combined.getdata())-min(combined.getdata()),150)
    def test_thin_film_reflection_includes_phase_reversal(self):
        for wavelength in [450,550,650]:
            self.assertAlmostEqual(m.reflectance(0,wavelength),0)
            self.assertAlmostEqual(m.reflectance(wavelength/(4*1.33),wavelength),1)
            self.assertAlmostEqual(m.reflectance(wavelength/(2*1.33),wavelength),0)
        self.assertNotEqual(m.film_rgb(170),m.film_rgb(320))
    def test_bonded_metal_bends_towards_less_expanding_layer(self):
        cold=m.bimetal_state(0);hot=m.bimetal_state(1)
        self.assertEqual(cold['length_a'],cold['length_b'])
        self.assertGreater(hot['length_a'],hot['length_b'])
        self.assertGreater(hot['tip_y'],cold['tip_y'])
        self.assertTrue(cold['contact_closed']);self.assertFalse(hot['contact_closed'])
        self.assertEqual(hot['heater_on'],hot['contact_closed'])
    def test_all_views_render_and_core_motion_is_real(self):
        for kind,modes in m.MODES.items():
            views=[]
            for mode in modes:
                scene={'title':'看见物理机制','narration':'观察图中的变化。','diagram':{'kind':kind,'mode':mode,'message':'定性机制示意'}}
                a=m.render_frame({},scene,.5,6,13);b=m.render_frame({},scene,2.8,6,13)
                self.assertEqual(a.size,(720,1280));views.append(a.crop((30,340,690,1030)).tobytes())
                if mode in m.MOVING_MODES:
                    self.assertNotEqual(a.crop((30,340,690,1030)).tobytes(),b.crop((30,340,690,1030)).tobytes(),mode)
            self.assertGreaterEqual(len(set(views)),6)
    def test_mesh_shift_has_simultaneous_before_after_evidence(self):
        from unittest.mock import patch
        p=m.Painter()
        with patch.object(m,'paste_mesh',wraps=m.paste_mesh) as draw:
            m.moire_diagram(p,2.2,'mesh-shift')
        self.assertEqual(draw.call_count,2)
        before,after=draw.call_args_list
        self.assertEqual(before.args[3],after.args[3])
        self.assertEqual(before.args[4],0)
        self.assertGreater(after.args[4],.5)
    def test_unknown_modes_never_render_a_fallback(self):
        with self.assertRaises(ValueError):m.render_frame({}, {'diagram':{'kind':'moire','mode':'not-implemented'}},0,6,13)
if __name__=='__main__':unittest.main()
