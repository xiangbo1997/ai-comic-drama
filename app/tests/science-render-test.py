import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('render', Path(__file__).parents[1] / 'scripts/science-daily/render.py')
render = importlib.util.module_from_spec(spec)
spec.loader.exec_module(render)

class MechanismTests(unittest.TestCase):
    def test_cycle_return_arrows_reverse_the_main_direction(self):
        from unittest.mock import patch
        from PIL import Image, ImageDraw
        for direction in ['left-to-right','right-to-left']:
            with patch.object(render,'flow') as flow:
                render.diagram(ImageDraw.Draw(Image.new('RGB',(720,1280))),{'kind':'cycle','cards':['受热','上升','返回受热处'],'direction':direction},1)
                args=flow.call_args.args
                self.assertEqual(args[1][0]>args[2][0],direction=='left-to-right')
    def test_notes_cards_never_draw_causal_arrows(self):
        from unittest.mock import patch
        from PIL import Image, ImageDraw
        spec={'kind':'notes','cards':['同一密度','相同重力','静止水体'],'direction':'left-to-right'}
        for t in [0,1,3]:
            with patch.object(render,'flow') as flow:
                render.diagram(ImageDraw.Draw(Image.new('RGB',(720,1280))),spec,t)
                flow.assert_not_called()
    def test_condensation_is_exterior_and_conditions_differ(self):
        for mode in ['cold-warm', 'humid-dry']:
            state = render.mechanism_state({'kind':'condensation','mode':mode}, 2)
            self.assertGreater(len(state[0]['drops']), len(state[1]['drops']))
            for panel in state:
                for x,y in panel['drops']:
                    self.assertGreater(abs(x-panel['cx']), 65)
    def test_pressure_compares_temperature_not_bubble_count(self):
        state = render.mechanism_state({'kind':'pressure','mode':'open-sealed'}, 2)
        self.assertFalse(state[0]['sealed'])
        self.assertTrue(state[1]['sealed'])
        self.assertGreater(state[1]['temperatureHeight'],state[0]['temperatureHeight'])
        self.assertEqual(state[0]['bubbleCount'],state[1]['bubbleCount'])
    def test_charge_redistribution_conserves_total_charge_inside_same_can(self):
        for t in [0,1,3]:
            for mode in ['charges','far-near']:
                for state in render.mechanism_state({'kind':'electrostatic','mode':mode},t):
                    self.assertEqual(len(state['positive']),len(state['electrons']))
                    self.assertEqual(len(state['electrons']),6)
                    for x,y in state['electrons']:
                        self.assertTrue(state['canX']-85<x<state['canX']+85)
                        self.assertTrue(state['y']-65<y<state['y']+65)
        before,after = [render.mechanism_state({'kind':'electrostatic','mode':'charges'},t)[0] for t in [0,3]]
        self.assertGreater(sum(x for x,y in after['electrons']),sum(x for x,y in before['electrons']))
        self.assertEqual(before['positive'],after['positive'])

if __name__ == '__main__': unittest.main()
