import importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('quality_frames',Path(__file__).parents[1]/'scripts/science-daily/quality-frames.py')
q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)

class FinalMediaTests(unittest.TestCase):
    def fixture(self,root):
        scenes=[{'key':f's{i+1}','narration':'热水上升。','subtitleCues':[{'text':'热水上升。','startSec':0,'endSec':3}]}for i in range(6)]
        timeline=[{'key':f's{i+1}','startSec':i*5,'durationSec':5,'speechSec':4}for i in range(6)]
        for f,obj in [('script.json',{'scenes':scenes}),('render-script.json',{'scenes':scenes}),('timeline.json',timeline)]:
            (root/f).write_text(json.dumps(obj,ensure_ascii=False))
        return scenes,timeline
    def test_mismatching_subtitles_are_blocked_before_frame_review(self):
        with tempfile.TemporaryDirectory()as d:
            root=Path(d);scenes,_=self.fixture(root);scenes[0]['subtitleCues'][0]['text']='冷水下沉。';(root/'render-script.json').write_text(json.dumps({'scenes':scenes}))
            with patch.object(q,'execute')as execute:
                with self.assertRaisesRegex(RuntimeError,'QUALITY_CAPTIONS_MISMATCH'):q.extract(root)
                execute.assert_not_called()
    def test_speech_overflow_and_bad_subtitle_times_cannot_pass(self):
        for mode in ['speech','subtitle']:
            with tempfile.TemporaryDirectory()as d:
                root=Path(d);scenes,times=self.fixture(root)
                if mode=='speech':times[0]['speechSec']=6;(root/'timeline.json').write_text(json.dumps(times))
                else:scenes[0]['subtitleCues'][0]['endSec']=5;(root/'render-script.json').write_text(json.dumps({'scenes':scenes}))
                probe={'format':{'duration':'30'},'streams':[{'codec_type':'audio'}]}
                with patch.object(q,'execute',return_value=json.dumps(probe)):
                    with self.assertRaisesRegex(RuntimeError,'QUALITY_SPEECH_OVERFLOW|QUALITY_CAPTION_TIMING_INVALID'):q.extract(root)
if __name__=='__main__':unittest.main()
