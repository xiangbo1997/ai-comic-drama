import unittest, sys, math
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'scripts/science-daily'))
import heat_magnet as m
class HeatMagnetTests(unittest.TestCase):
 def test_heat_recovery_balances_energy_and_does_not_exceed_inlets(self):
  for e in [0,.3,.75,1]:
   a=m.recovery_state(e);self.assertAlmostEqual(a['fresh']-a['outdoor'],a['indoor']-a['exhaust'])
   self.assertLessEqual(a['fresh'],a['indoor']);self.assertGreaterEqual(a['exhaust'],a['outdoor'])
  self.assertEqual(m.recovery_state(0)['fresh'],0)
 def test_floor_releases_stored_energy_after_switch_off(self):
  a=m.floor_state(0);b=m.floor_state(3);c=m.floor_state(9)
  self.assertGreater(a['temperature'],b['temperature']);self.assertGreater(b['temperature'],c['temperature'])
  self.assertAlmostEqual(b['stored']+b['released'],a['stored'])
  self.assertGreater(b['heat_flow'],0);self.assertEqual(b['heater'],0)
  self.assertGreater(m.floor_state(5,8)['temperature'],m.floor_state(5,2)['temperature'])
 def test_hysteresis_has_remanence_coercivity_and_closed_loop_loss(self):
  self.assertGreater(m.magnetic_state(math.pi/2)['M'],0)
  self.assertLess(m.magnetic_state(3*math.pi/2)['M'],0)
  self.assertNotAlmostEqual(m.magnetic_state(math.pi/3)['M'],m.magnetic_state(5*math.pi/3)['M'])
  self.assertGreater(m.loop_area(),0);self.assertAlmostEqual(m.loop_area(lag=0),0,places=6)
  self.assertAlmostEqual(m.magnetic_state(0)['M'],m.magnetic_state(2*math.pi)['M'])
 def test_exchanger_labels_identify_destination_without_arrow_ambiguity(self):
  from unittest.mock import patch
  from convection import Painter
  p=Painter()
  with patch.object(p,'text',wraps=p.text) as labels:m.exchanger(p,1)
  words=[c.args[1] for c in labels.call_args_list]
  self.assertIn('冷新风向左进入室内',words)
  self.assertIn('暖排风向右排出室外',words)
 def test_heat_opening_moves_from_room_to_exchange_without_changing_text(self):
  scene={'title':'相同标题','narration':'相同口播','diagram':{'kind':'heatRecovery','mode':'hr-room','message':'相同说明'}}
  a=m.render_frame({},scene,.6,8,31);b=m.render_frame({},scene,2.2,8,31)
  self.assertNotEqual(a.crop((40,350,680,1035)).tobytes(),b.crop((40,350,680,1035)).tobytes())
 def test_magnetic_domains_are_parallel_and_antiparallel_and_prediction_hides_them(self):
  from unittest.mock import patch
  from convection import Painter,CORAL
  p=Painter()
  with patch.object(p,'arrow',wraps=p.arrow) as arrows:m.magnet(p,2.6,'mag-domains')
  domains=[c.args for c in arrows.call_args_list if c.args[2]==CORAL]
  self.assertEqual(len(domains),18)
  self.assertTrue(all(a[0][1]==a[1][1] for a in domains))
  self.assertEqual(sum(a[1][0]>a[0][0] for a in domains[:9]),8)
  self.assertEqual(sum(a[1][0]>a[0][0] for a in domains[9:]),4)
  with patch.object(p,'arrow',wraps=p.arrow) as arrows:m.magnet(p,2.6,'mag-guess')
  self.assertFalse(any(c.args[2]==CORAL for c in arrows.call_args_list))
 def test_modes_are_strict_distinct_and_have_actual_motion(self):
  from render import frame
  for kind,modes in m.MODES.items():
   views=[]
   for mode in modes:
    scene={'title':'观察','narration':'实际机制','diagram':{'kind':kind,'mode':mode,'message':'定性模型'}}
    a=frame({},scene,.3,6,31);b=frame({},scene,2.6,6,31)
    self.assertEqual(a.size,(720,1280));views.append(a.crop((40,350,680,1035)).tobytes())
    self.assertNotEqual(views[-1],b.crop((40,350,680,1035)).tobytes(),mode)
   self.assertEqual(len(set(views)),len(modes))
   with self.assertRaises(ValueError):m.render_frame({}, {'diagram':{'kind':kind,'mode':'invented'}},0,6,31)
if __name__=='__main__':unittest.main()
