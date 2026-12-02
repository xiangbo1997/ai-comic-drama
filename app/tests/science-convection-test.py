import importlib.util
from pathlib import Path
import unittest,math
spec=importlib.util.spec_from_file_location('convection',Path(__file__).parents[1]/'scripts/science-daily/convection.py')
c=importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)

class ConvectionTests(unittest.TestCase):
    def test_density_comparison_preserves_water_amount(self):
        for t in [0,.5,2,6]:
            a,b=c.density_state(t)
            self.assertEqual(len(a['markers']),len(b['markers']))
            self.assertGreaterEqual(b['width']*b['height'],a['width']*a['height'])
        a,b=c.density_state(3)
        self.assertGreater(b['width']*b['height'],a['width']*a['height'])
    def test_warm_flow_rises_and_outer_cold_flow_sinks(self):
        for side in [-1,1]:
            start=c.stream_point(0,side);later=c.stream_point(.01,side)
            self.assertLess(later[1],start[1])
            start=c.stream_point(.5,side);later=c.stream_point(.51,side)
            self.assertGreater(later[1],start[1])
    def test_paths_remain_inside_water_and_close_without_jump(self):
        for side in [-1,1]:
            self.assertAlmostEqual(math.dist(c.stream_point(0,side),c.stream_point(1,side)),0)
            for n in range(101):
                x,y=c.stream_point(n/100,side)
                self.assertTrue(118<x<602 and 485<y<852)
    def test_scenes_really_change_visual_explanation(self):
        modes=['heat-start','guess-rise','density-change','warm-rise','cool-sink','water-loop','free-water','heat-transfer']
        digests=[]
        for mode in modes:
            im=c.render_frame({'title':'水未开，为何流动？','scenes':[]},{'narration':'同样多的水受热后会膨胀。','diagram':{'mode':mode},'subtitleCues':[]},2,5,8)
            self.assertEqual(im.size,(720,1280));digests.append(im.tobytes())
        self.assertEqual(len(set(digests)),len(modes))
if __name__=='__main__':unittest.main()
