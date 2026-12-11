import unittest,sys,math
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'scripts/science-daily'))
import everyday_mechanics as m
class EverydayMechanics(unittest.TestCase):
 def test_induction_is_rate_of_change_with_joule_heating(self):
  a=m.induction_state(0);b=m.induction_state(.5);c=m.induction_state(1)
  self.assertAlmostEqual(b['emf'],0,places=7)
  self.assertAlmostEqual(a['emf'],-c['emf'])
  self.assertGreater(a['power'],0)
  self.assertEqual(m.induction_state(2,alternating=False)['power'],0)
 def test_evaporation_preserves_particle_identity_and_energy_selection(self):
  before=m.evaporation_state(0);after=m.evaporation_state(3)
  self.assertEqual(len(before['liquid']),len(after['liquid'])+len(after['escaped']))
  self.assertTrue(all(p['surface'] for p in after['escaped']))
  self.assertLess(after['mean_energy'],before['mean_energy'])
  self.assertEqual(len({p['id'] for p in after['liquid']+after['escaped']}),len(before['liquid']))
 def test_torque_uses_perpendicular_distance(self):
  self.assertAlmostEqual(m.torque(2,3,90),6)
  self.assertAlmostEqual(m.torque(2,3,30),3)
  self.assertAlmostEqual(m.torque(2,3,0),0)
  self.assertAlmostEqual(m.force_for_torque(6,2),3)
  self.assertGreater(m.force_for_torque(6,.5),m.force_for_torque(6,2))
 def test_all_views_have_mechanisms_and_motion(self):
  for kind,modes in m.MODES.items():
   views=[]
   for mode in modes:
    scene={'title':'观察机制','narration':'观察实际演示。','diagram':{'kind':kind,'mode':mode,'message':'物理原理示意'}}
    a=m.render_frame({},scene,.3,6,16);b=m.render_frame({},scene,2.6,6,16)
    self.assertEqual(a.size,(720,1280))
    views.append(a.crop((30,340,690,1030)).tobytes())
    if mode in m.MOVING_MODES:self.assertNotEqual(views[-1],b.crop((30,340,690,1030)).tobytes(),mode)
   self.assertGreaterEqual(len(set(views)),6)
 def test_wrong_mode_rejected(self):
  with self.assertRaises(ValueError):m.render_frame({}, {'diagram':{'kind':'inductionCooktop','mode':'toothbrush'}},0,6,16)
 def test_cooktop_opening_prediction_and_field_have_distinct_physical_views(self):
  views=[]
  for mode in ['cooktop','cooktop-guess','cooktop-field']:
   scene={'title':'相同标题','narration':'相同字幕','diagram':{'kind':'inductionCooktop','mode':mode,'message':'相同文字'}}
   views.append(m.render_frame({},scene,2.6,6,16).crop((45,440,675,930)).tobytes())
  self.assertEqual(len(set(views)),3,'不能靠改标题替代不同的机制画面')
 def test_door_prediction_never_calls_equal_force_equal_effect(self):
  from unittest.mock import patch
  p=m.Painter()
  with patch.object(p,'text',wraps=p.text)as words:
   m.lever_diagram(p,2.6,'door-guess')
  labels=' '.join(c.args[1]for c in words.call_args_list)
  self.assertNotIn('同效果',labels)
  self.assertNotIn('相同转动效果',labels)
 def test_door_comparison_draws_equal_force_or_equal_torque_as_stated(self):
  from unittest.mock import patch
  for mode in ['door-guess','door-force']:
   p=m.Painter()
   with patch.object(m,'door_panel',wraps=m.door_panel)as draw:m.lever_diagram(p,2.6,mode)
   a,b=draw.call_args_list
   if mode=='door-guess':self.assertEqual(a.args[6],b.args[6])
   else:self.assertAlmostEqual(a.args[5]*a.args[6],b.args[5]*b.args[6])
if __name__=='__main__':unittest.main()
