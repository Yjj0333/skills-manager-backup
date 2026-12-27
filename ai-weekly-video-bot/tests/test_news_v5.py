import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from runtime import news_board, news_events, news_signals, manifest
from runtime.news_signals import ArticleParser, compare_heat, visual_result

NOW = dt.datetime(2026,12,27,12,tzinfo=dt.timezone.utc)


def item(title,num=1,**fields):
    link = f"https://example.org/{num}"
    return dict({"title":title, "url":link, "norm_url":link, "source":f"source{num}", "kind":"media",
                 "selection_rank":num, "importance_score":85, "published_at":NOW.isoformat()},**fields)


def parse(html):
    reader = ArticleParser("https://example.org/one")
    reader.feed(html)
    reader.close()
    return reader.result()


class EventTests(unittest.TestCase):
    def test_cross_language_and_conservative_grouping(self):
        rows = [item("Animating worlds",kind="official"), item("OpenAI 展示 3D 动画",2,summary="文章题为《Animating worlds》"),
                item("腾讯开源混元 Hy4.1 flash",3), item("百灵发布 Ling-3.3-flash",4),
                item("DeepSeek launches v3.1",5), item("DeepSeek launches v3.2",6)]
        events = news_events.group_events(rows)
        self.assertEqual(len(events),5)
        self.assertEqual(events[0]["url"],rows[0]["url"])
        self.assertEqual(len(events[0]["sources"]),2)

    def test_action_conflict(self):
        events = news_events.group_events([item("Qwen 3.2 发布"),item("Qwen 3.2 降价",2)])
        self.assertEqual(len(events),2)

    def test_aliases_and_quota(self):
        names = ["DeepSeek","千问","GLM","豆包","Kling","Kimi","MiniMax","混元","ERNIE","百灵"]
        rows = [item("Thread "+str(i),i) for i in range(1,27)]
        rows += [item(name+" 发布",30+i,importance_score=50) for i,name in enumerate(names)]
        rows.append(item("Unrelated tool",45,summary="Uses DeepSeek, Qwen, Kimi."))
        events = news_events.group_events(rows)
        compare_heat(events,[],NOW)
        ranked = news_events.rank_events(events,NOW,168)
        self.assertEqual(sum(e["focus"] for e in ranked),10)
        self.assertEqual(sum(e["focus"] for e in ranked[:24]),4)
        self.assertEqual(sum(e["recommended"] for e in ranked),24)
        self.assertFalse(next(e for e in ranked if e["title"]=="Unrelated tool")["domestic"])

    def test_media_and_noise(self):
        result = parse('<main><video><source src="/movie.mp4"></video><a href="/demo">Live demo</a>'
                       '<img src="/img.jpg" alt="Before and after"><img src="/fig.png" alt="Architecture">'
                       '<img alt="graph" src="/avatar.png"><aside><video src="/ad.mp4"></video></aside></main>')
        stats = visual_result([result])
        self.assertEqual(stats["visual"],100)
        self.assertFalse(any("avatar" in e["url"] or "ad.mp4" in e["url"] for e in stats["evidence"]))

    def test_unavailable_is_missing(self):
        for pages in ([],[{"state":"failed","evidence":[]}]):
            self.assertIsNone(visual_result(pages)["visual"])
        self.assertEqual(visual_result([parse("<article>"+"news "*80+"</article>")])["visual"],0)
        self.assertFalse(news_signals.web_url("javascript:alert(0)"))
        with self.assertRaises(ValueError):
            news_signals.validate_public("http://127.0.0.1/a")

    def test_daily_change_and_missing_metrics(self):
        e = news_events.group_events([item("App",stars=90,points=14)])
        first=compare_heat(e,[],NOW)
        self.assertIsNone(e[0]["heat"])
        del e[0]["sources"][0]["points"]
        e[0]["sources"][0]["stars"]=110
        compare_heat(e,[first],NOW+dt.timedelta(days=2))
        self.assertTrue(e[0]["rising"])
        self.assertEqual(next(r["per_day"] for r in e[0]["changes"] if r["metric"]=="stars"),10)
        self.assertNotIn("points",{r["metric"] for r in e[0]["changes"]})
        compare_heat(e,[first],NOW+dt.timedelta(days=31))
        self.assertIsNone(e[0]["heat"])

    def test_missing_dimensions_renormalize(self):
        e=news_events.group_events([item("Demo",importance_score=70)])
        compare_heat(e,[],NOW)
        self.assertEqual(news_events.rank_events(e,NOW,168)[0]["score"],75)

    def test_offline_rebuild_and_old_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for mode in ("weekly","deep"):
                folder,run=manifest.create_run(mode,output_root=root,run_id="demo-"+mode,public_only=True)
                self.assertIn("news_events.json",run["stages"][0]["outputs"])
                with self.assertRaises(ValueError):
                    news_board.rebuild(folder)
                raw={"articles":[item("<"+"/script><div>")],"hours":168,"fetched_at":NOW.isoformat()}
                (folder/"raw_pulse.json").write_text(json.dumps(raw),encoding="utf8")
                with patch("runtime.news_board.inspect_events",return_value={}):
                    data=news_board.intake(folder,run["run_id"],root/"state")
                before=(folder/"news_board.html").read_bytes()
                with patch("runtime.news_board.inspect_events",side_effect=AssertionError):
                    news_board.rebuild(folder)
                self.assertEqual(before,(folder/"news_board.html").read_bytes())
                self.assertNotIn(b"</script><div>",before)
                with self.assertRaises(ValueError):
                    news_board.render(folder,data,{"run_id":"unknown","events":{}})
