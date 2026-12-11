import unittest,sys,math
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'scripts/science-daily'))
import ice_chain_night as m
class IceChainNightTests(unittest.TestCase):
 def test_shear_retains_initial_positions_and_fixed_bulk_while_surface_moves(self):
  a=m.shear_state(0);b=m.shear_state(2.6)
  self.assertEqual(a['bulk'],b['bulk']);self.assertEqual(a['initial'],b['initial'])
  self.assertEqual(a['surface'],a['initial']);self.assertGreater(b['shoeShift'],0)
  self.assertTrue(all(after[0]>before[0]for before,after in zip(b['initial'],b['surface'])))
  self.assertGreater(b['surface'][0][0]-b['initial'][0][0],b['surface'][5][0]-b['initial'][5][0])
 def test_surface_mobility_keeps_bulk_crystal_and_particle_count(self):
  a=m.ice_state(.3);b=m.ice_state(2.6)
  self.assertEqual(a['bulk'],b['bulk']);self.assertEqual(len(a['surface']),len(b['surface']))
  self.assertNotEqual(a['surface'],b['surface']);self.assertTrue(all(y<600 for x,y in b['surface']))
  self.assertTrue(all(y>=640 for x,y in b['bulk']))
 def test_chain_contact_uses_same_load_but_smaller_area_and_resists_slip(self):
  a=m.chain_state(False,1);b=m.chain_state(True,1)
  self.assertEqual(a['load'],b['load']);self.assertLess(b['area'],a['area'])
  self.assertGreater(b['pressure'],a['pressure']);self.assertGreater(b['penetration'],a['penetration'])
  self.assertGreater(b['resistance'],a['resistance']);self.assertGreater(b['driveForce'],0)
 def test_stack_adds_exposures_not_digital_gain_and_alignment_preserves_edges(self):
  frames=m.exposure_frames();self.assertEqual(len(frames),4)
  self.assertTrue(all(len(f)==len(frames[0])for f in frames))
  avg=m.average_exposures(frames);truth=m.signal_pattern()
  error=lambda v:sum((x-y)**2 for x,y in zip(v,truth))/len(truth)
  self.assertLess(error(avg),sum(error(f)for f in frames)/4)
  self.assertAlmostEqual(m.stack_state(4)['snrGain'],2)
  self.assertEqual(m.stack_state(4)['photons'],4*m.stack_state(1)['photons'])
  for n in [0,-1]:
   with self.assertRaises(ValueError):m.stack_state(n)
 def test_modes_are_distinct_move_within_diagram_and_unknown_fails(self):
  from render import frame
  for kind,modes in m.MODES.items():
   views=[]
   for mode in modes:
    s={'title':'同一标题','narration':'相同口播','diagram':{'kind':kind,'mode':mode,'message':'定性模型'}}
    a=frame({},s,.3,8,34);b=frame({},s,2.6,8,34)
    self.assertEqual(a.size,(720,1280));views.append(a.crop((40,350,680,1035)).tobytes())
    self.assertTrue(views[-1] != b.crop((40,350,680,1035)).tobytes(),mode)
   self.assertEqual(len(set(views)),len(modes),kind)
   with self.assertRaises(ValueError):m.render_frame({}, {'diagram':{'kind':kind,'mode':'invented'}},0,6,34)
 def test_driven_tire_and_contact_forces_have_consistent_directions(self):
  from unittest.mock import patch
  from convection import Painter,TEAL,BLUE,MUTED
  p=Painter()
  with patch.object(p,'arrow',wraps=p.arrow)as arrows:m.chain(p,1,'chain-contact')
  green=[c.args for c in arrows.call_args_list if c.args[2]==TEAL]
  blue=[c.args for c in arrows.call_args_list if c.args[2]==BLUE]
  self.assertTrue(green and all(a[1][0]>a[0][0]for a in green))
  self.assertTrue(blue and all(a[1][0]<a[0][0]for a in blue))
  with patch.object(p,'line',wraps=p.line)as lines:m.wheel(p,360,600,100,.2,True)
  spoke=next(c.args[0]for c in lines.call_args_list if c.args[1]==MUTED)
  self.assertGreater(spoke[1][1],spoke[0][1])
 def test_alignment_displays_all_four_inputs_used_by_merged_output(self):
  from unittest.mock import patch
  from convection import Painter
  p=Painter()
  with patch.object(m,'photo',wraps=m.photo)as photos:m.night(p,2.6,'night-align')
  inputs=[c.args[4]for c in photos.call_args_list if not c.kwargs.get('merged')]
  self.assertEqual(inputs,[0,1,2,3])
  self.assertEqual(sum(bool(c.kwargs.get('merged'))for c in photos.call_args_list),1)
 def test_brightening_uses_same_sample_and_actually_increases_brightness(self):
  from unittest.mock import patch
  from convection import Painter
  p=Painter()
  with patch.object(m,'photo',wraps=m.photo)as photos:m.night(p,2.6,'night-guess')
  calls=photos.call_args_list;self.assertEqual(len(calls),2)
  self.assertEqual(calls[0].args[4],calls[1].args[4])
  self.assertLess(calls[0].kwargs['gain'],calls[1].kwargs['gain'])
  dark=m.photo_pixels(0,gain=.4);light=m.photo_pixels(0,gain=.8)
  self.assertGreater(sum(sum(v)for v in light.getdata()),sum(sum(v)for v in dark.getdata()))
 def test_invalid_averaging_does_not_silently_merge_mismatched_sensors(self):
  for frames in [[],[[1],[1,2]]]:
   with self.assertRaises(ValueError):m.average_exposures(frames)
 def test_cover_has_subject_and_opening_changes_without_changing_caption(self):
  from render import frame
  for k,modes in m.MODES.items():
   s={'title':'同一标题','narration':'相同口播','diagram':{'kind':k,'mode':modes[0],'message':'定性模型'}}
   a=frame({},s,.6,8,34);b=frame({},s,2.2,8,34)
   self.assertTrue(a.crop((40,350,680,1035)).tobytes() != b.crop((40,350,680,1035)).tobytes())
   c=frame({'coverHeadline':'具体物件，为什么','object':'主体名称','scenes':[s]},s,0,1,34,cover=True)
   self.assertEqual(c.size,(720,1280))
if __name__=='__main__':unittest.main()
