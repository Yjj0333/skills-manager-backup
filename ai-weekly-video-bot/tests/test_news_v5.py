import datetime as dt
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from runtime import news_board, news_events, news_pool, news_signals, manifest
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

    def test_report_requires_exact_article_and_compatible_version_and_action(self):
        url = "https://openai.com/index/model?edition=A"
        official = item("Introducing GPT‑5.2 Pro", kind="official", url=url, norm_url=url, source="OpenAI")
        report = item("发布 GPT-5.2 Pro", 2, kind="zh_media")
        def grouped(title=report["title"], ref="https://www.openai.com/index/model/?edition=A&utm_source=x#part"):
            pages = {report["url"]: {"state":"checked", "links":[ref], "evidence":[]}}
            return news_events.group_events([dict(report, title=title), official], pages)
        result = grouped()
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["url"], url)
        self.assertEqual(result[0]["versions"], ["5.2"])
        for title in ("发布 GPT-5.1 Pro", "发布 GPT-5.2 Flash", "实测 GPT-5.2 Pro", "发布 Gemini 5.2 Pro"):
            with self.subTest(title=title):
                self.assertEqual(len(grouped(title)), 2)
        for ref in ("https://openai.com/index/model?edition=B", "https://openai.com/index/model?edition=a",
                    "https://openai.com/index/MODEL?edition=A", "https://other.org/index/model?edition=A"):
            self.assertEqual(len(grouped(ref=ref)), 2)

    def test_official_cross_links_and_unrelated_versions(self):
        first = item("Introducing Voyager", kind="official", source="OpenAI",
                     url="https://openai.com/index/voyager", norm_url="https://openai.com/index/voyager")
        poem = item("A Sonnet for Another Machine", 2, kind="official", source="OpenAI")
        pages = {poem["url"]:{"state":"checked", "links":[first["url"]], "evidence":[]}}
        result = news_events.group_events([first, poem], pages)
        self.assertEqual(len(result), 2)
        self.assertEqual(result[1]["vendors"], ["OpenAI"])
        for title in ("销量涨了 83.3%", "Up to 4.5x faster", "A model with 72.9M parameters"):
            self.assertFalse(news_events.identify(item(title))["versions"])
        self.assertEqual(news_events.identify(item("DeepSeek v3.2."))["versions"], {"3.2"})

    def test_related_version_is_not_a_merger(self):
        events = news_events.group_events([item("Moonshot Kimi 3.2 Flash"), item("Kimi K3.2 Flash", 2)])
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["related"], ["E002"])
        self.assertEqual(events[1]["related"], ["E001"])

    def test_bilingual_api_launch_and_old_publishers(self):
        official = item("DeepSeek · Search API now supports image search", kind="official", release=True)
        report = item("DeepSeek开放图片搜索API", 2, kind="zh_media")
        before = compare_heat(news_events.group_events([official]) + news_events.group_events([report]), [], NOW)
        merged = news_events.group_events([official,report])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["action"], "上线")
        compare_heat(merged,[before],NOW+dt.timedelta(hours=1))
        self.assertFalse(merged[0]["rising"])
        self.assertEqual([c["delta"] for c in merged[0]["changes"]], [0])
        for other in (dict(report,title="DeepSeek开放图片生成API"), dict(report,title="实测 DeepSeek 图片搜索API"),
                      dict(report,title="百度文心开放图片搜索API"), dict(report,title="DeepSeek 图片搜索API降价"),
                      dict(report,published_at=(NOW-dt.timedelta(hours=49)).isoformat())):
            self.assertEqual(len(news_events.group_events([official,other])), 2)

    def test_incidental_mentions_are_not_domestic_events(self):
        for title in ("Example: Supports GGUF, MLX, Qwen4 and DeepSeek-V4.1",
                      "Other model competitive with Qwen3", "Some app 兼容千问"):
            self.assertFalse(news_events.identify(item(title,kind="activity"))["domestic"])
        self.assertEqual(news_events.identify(item("Kimi supports new tasks",kind="discussion"))["domestic"], ["月之暗面"])

    def test_output_prices_are_not_sample_outputs(self):
        page = parse('<main><img alt="Benchmark results" src="chart.png">'
                     '<img alt="Pricing per million tokens. Input costs 1, output 2" src="price.png"></main>')
        self.assertEqual(visual_result([page])["visual"], 25)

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

    def test_homepage_preserves_scores_and_avoids_single_source(self):
        rows = [item(f"Title {i}", i, source="single", importance_score=90) for i in range(40)]
        rows += [item(f"Release {i}", 40+i, source=f"outlet{i}", importance_score=85) for i in range(8)]
        ranked = news_events.rank_events(news_events.group_events(rows), NOW, 168)
        self.assertEqual(len({e["sources"][0]["source"] for e in ranked[:4]}), 4)
        self.assertEqual(len({e["sources"][0]["source"] for e in ranked[:24]}), 9)
        self.assertEqual([e["recommended"] for e in ranked], [True]*24 + [False]*24)
        self.assertEqual([e["score"] for e in ranked[:2]], [91.7, 87.5])

    def test_widget_article_path_and_outside_body_are_not_assets(self):
        checked = parse('<main><video src="/promo.mp4"></video><article>' + "正文"*100 +
                        '<div class="related-news"><video src="/other.mp4"></video></div>'
                        '<a href="https://huggingface.co/spaces/librarian-bots/recommend_similar_papers">this</a>'
                        '<a href="https://example.org/interactive/2026/profile">profile</a>'
                        '<img src="/img.jpg" alt="A photograph"><footer><a href="/demo">Live demo</a></footer>'
                        '</article></main>')
        self.assertEqual(visual_result([checked])["visual"], 0)
        self.assertEqual(len(checked["links"]), 2)
        with self.assertRaises(ValueError):
            parse("<main>" + "boilerplate "*50 + "<article>Sign in</article></main>")

    def test_noscript_sources_and_real_demos_still_count(self):
        checked = parse('<article><noscript><video><source src="/clip.mp4"></video></noscript>'
                        '<a href="https://huggingface.co/spaces/team/project">Demo</a>'
                        '<video src="/clip2.mp4"></video></article>')
        self.assertEqual(visual_result([checked])["visual"], 65)
        self.assertEqual(checked["evidence"][0]["url"], "https://example.org/clip.mp4")

    def test_only_dated_update_scope_is_inspected(self):
        base = "https://api-docs.deepseek.com/updates/"
        body = ('<article><h2 id="date-2026-12-26">Today</h2><h3>New model</h3>' + "new "*70 +
                '<h2 id="date-2026-12-25">Yesterday</h2><h3>Demo</h3><video src="old.mp4"></video></article>')
        rows = news_pool.parse_updates(body.encode(), "DeepSeek 更新", base, NOW-dt.timedelta(days=3), NOW)
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(*[news_pool.normalize_url(row["url"]) for row in rows])
        with patch.object(news_signals, "read_page", return_value=(base, body)):
            self.assertEqual(visual_result([news_signals.inspect_page(rows[0]["url"])])["visual"], 0)
            self.assertEqual(visual_result([news_signals.inspect_page(rows[1]["url"])])["visual"], 40)
            self.assertIsNone(visual_result([news_signals.inspect_page(base+"#date-2026-12-24")])["visual"])

    def test_all_failures_stay_unknown_and_inspections_are_bounded(self):
        rows = [item(f"Story {i}", i) for i in range(41)] + [item("GLM-5.4 发布", 50)]
        events = news_events.group_events(rows)
        with patch.object(news_signals, "read_page", side_effect=TimeoutError()) as read:
            pages = news_signals.inspect_events(events, limit=60)
            self.assertEqual(read.call_count, 30)
            self.assertIn(rows[-1]["url"], pages)
            self.assertEqual(news_signals.inspect_events(events, limit=0), {})
        ranked = news_events.rank_events(news_events.group_events(rows,pages), NOW, 168)
        self.assertTrue(all(e["visual"] is None and e["visual_state"] == "待核实" and not e["high_visual"] for e in ranked))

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

    def test_separate_repo_thread_and_publisher_baselines(self):
        events = news_events.group_events([item("Report", stars=8, points=50, hn_id="5", comments=None)])
        snap = compare_heat(events, [], NOW)
        source = events[0]["sources"][0]
        source.update(stars=10, points=5, hn_id="6", mentions=[{"source":"second","kind":"media"}])
        compare_heat(events, [snap], NOW+dt.timedelta(hours=6))
        self.assertEqual({r["metric"]:r["delta"] for r in events[0]["changes"]}, {"reports":1, "stars":2})

    def test_observation_file_retention_replay_and_failed_callback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "observations.json"
            def observe(when, stars):
                events = news_events.group_events([item("Project", kind="opensource",stars=stars)])
                news_signals.record_heat(events, root, when, lambda: None)
                return events[0]
            self.assertIsNone(observe(NOW-dt.timedelta(days=31), 8)["heat"])
            observe(NOW-dt.timedelta(days=30), 12)
            current = observe(NOW, 42)
            self.assertEqual(current["changes"][0]["per_day"], 1)
            self.assertEqual(current["changes"][0]["delta"], 30)
            observe(NOW, 42)
            saved = path.read_bytes()
            self.assertEqual(len(json.loads(saved)), 2)
            def fail():
                raise RuntimeError("failed ranking")
            with self.assertRaisesRegex(RuntimeError, "failed ranking"):
                news_signals.record_heat(news_events.group_events([item("Project")]), root,
                                         NOW+dt.timedelta(days=1), fail)
            self.assertFalse((root/".lock").exists())
            self.assertEqual(path.read_bytes(), saved)

    def test_rebuild_reports_missing_guides_without_network_or_state_changes(self):
        rows = [item(f"Article {i}", i) for i in range(25)] + [item("Kimi 模型体验", 30, importance_score=1)]
        data = news_board.event_index({"articles":rows, "hours":168, "fetched_at":NOW.isoformat()}, "demo")
        guide = {"run_id":"demo", "edition":data["edition"], "events":{}}
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = folder/"news_events.json"
            original = json.dumps(data).encode()
            path.write_bytes(original)
            missing = news_board.rebuild(folder)
            self.assertEqual(len(missing),25)
            self.assertIn("E026",missing)
            for key in missing:
                guide["events"][key] = {"title":"标题", "shot":"镜头", "angle":"角度"}
            (folder/"news_guide.json").write_text(json.dumps(guide), encoding="utf8")
            with patch.object(news_board,"inspect_events",side_effect=AssertionError), \
                    patch.object(news_board,"record_heat",side_effect=AssertionError):
                self.assertEqual(news_board.rebuild(folder), [])
            self.assertEqual(path.read_bytes(),original)
            before = (folder/"news_board.html").read_bytes()
            for invalid in ([1], dict(guide,edition="wrong"),dict(guide,events={"E001":None})):
                with self.assertRaises(ValueError):
                    news_board.render(folder,data,invalid)
            self.assertEqual((folder/"news_board.html").read_bytes(),before)

    def test_feed_retries_only_transient_errors(self):
        url = "https://example.org/feed"
        with patch.object(news_pool,"FEEDS",(("源",url,"zh_media",False),)), patch("time.sleep"):
            status = {}
            with patch.object(news_pool,"public_bytes",side_effect=[urllib.error.URLError("transient"), b"<rss/>"]) as get:
                news_pool.fetch_feeds(NOW, NOW, status)
                self.assertEqual(get.call_count,2)
                self.assertEqual(status["rss:源"],"ok (count=0, retried)")
            with patch.object(news_pool,"public_bytes",side_effect=urllib.error.HTTPError(url,403,"",{},None)) as get:
                news_pool.fetch_feeds(NOW, NOW, status)
                self.assertEqual(get.call_count,1)
                self.assertEqual(status["rss:源"],"error (HTTP 403)")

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
