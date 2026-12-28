import datetime as dt
import gzip
import io
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import fetch_news
from runtime import cli, commands, manifest, news_pool


class FetchNewsTests(unittest.TestCase):
    def test_hn_fallback_uses_multiple_queries_and_filters_false_positive(self):
        response = {
            "hits": [
                {
                    "objectID": "1",
                    "title": "A useful LLM evaluation technique",
                    "url": "https://example.com/llm",
                    "points": 180,
                    "num_comments": 40,
                    "created_at": "2026-12-27T00:00:00Z",
                },
                {
                    "objectID": "2",
                    "title": "Ask HN: a non-AI frontpage",
                    "url": "https://example.com/non-ai",
                    "points": 900,
                    "num_comments": 200,
                    "created_at": "2026-12-27T00:00:00Z",
                },
            ]
        }
        with patch.object(fetch_news, "public_json", return_value=response) as get_json:
            rows = fetch_news.fetch_hn_fallback(168, per_query=4)

        self.assertEqual(get_json.call_count, 4)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["provider"], "hn-fallback")
        self.assertIn("points", rows[0])

    def test_github_fallback_covers_new_and_recently_pushed_queries(self):
        repo = {
            "full_name": "acme/llm-tool",
            "description": "An open source LLM tool",
            "html_url": "https://github.com/acme/llm-tool",
            "stargazers_count": 420,
            "created_at": "2026-12-20T00:00:00Z",
            "pushed_at": "2026-12-27T00:00:00Z",
        }
        with patch.object(fetch_news, "public_json", return_value={"items": [repo]}) as get_json:
            rows = fetch_news.fetch_github_fallback(168, per_page=4)

        self.assertEqual(get_json.call_count, 4)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["stars"], 420)

    def test_diversify_for_selection_does_not_put_one_provider_first(self):
        rows = [
            {"title": f"HN {i}", "provider": "hn-fallback", "category": "discussion", "importance_score": 95}
            for i in range(4)
        ] + [
            {"title": "Official release", "provider": "ai-news-skill", "category": "news", "importance_score": 84},
            {"title": "Open source project", "provider": "github-fallback", "category": "opensource", "importance_score": 82},
        ]

        ranked = news_pool.diversify_for_selection(rows)

        self.assertEqual([row["selection_rank"] for row in ranked], list(range(1, 7)))
        self.assertEqual(len({row["provider"] for row in ranked[:3]}), 3)
        self.assertEqual(ranked[0]["provider"], "ai-news-skill")

    def test_hf_fallback_honors_requested_limit(self):
        entries = [{"paper": {"id": str(i), "title": f"Paper {i}", "summary": "summary"}} for i in range(20)]
        with patch.object(fetch_news, "public_json", return_value=entries):
            rows = fetch_news.fetch_hf_papers_fallback(limit=9)
        self.assertEqual(len(rows), 9)


    def test_github_marks_old_project_as_activity_and_skips_spam(self):
        repo = {"full_name": "team/model", "html_url": "https://github.com/team/model",
                "created_at": "2024-07-24T00:00:00Z", "pushed_at": "2026-12-27T00:00:00Z"}
        spam = {**repo, "full_name": "spam/llm-pojia", "html_url": "https://github.com/spam/llm-pojia"}
        replies = [{"items": [spam]}, {"items": []}, {"items": [repo]}, TimeoutError()]
        errors = []
        with patch.object(fetch_news, "public_json", side_effect=replies):
            rows = fetch_news.fetch_github_fallback(168, errors=errors)
        self.assertEqual(errors, ["TimeoutError"])
        self.assertEqual([r["kind"] for r in rows], ["activity"])
        self.assertEqual(rows[0]["published_at"], repo["pushed_at"])

    def test_partial_hn_failure_keeps_other_results(self):
        hit = {"objectID": "5", "title": "Claude release"}
        errors = []
        with patch.object(fetch_news, "public_json", side_effect=[TimeoutError(), {"hits": [hit]}, {"hits": []}, {"hits": []}]):
            rows = fetch_news.fetch_hn_fallback(24, errors=errors)
        self.assertEqual(errors, ["TimeoutError"])
        self.assertEqual([r["url"] for r in rows], ["https://news.ycombinator.com/item?id=5"])

    def test_domestic_queries_require_a_title_match_and_preserve_missing_counts(self):
        hits = [{"objectID":"1", "title":"GLM-5.4 Weights Released"},
                {"objectID":"2", "title":"Unrelated story"}]
        with patch.object(fetch_news, "public_json", return_value={"hits":hits}):
            rows = fetch_news.fetch_hn_fallback(168, domestic=True)
        self.assertEqual([r["hn_id"] for r in rows], ["1"])
        self.assertIsNone(rows[0]["points"])
        self.assertIsNone(rows[0]["comments"])


class NewsPoolTests(unittest.TestCase):
    def setUp(self):
        self.end = dt.datetime(2026, 12, 27, 12, tzinfo=dt.timezone.utc)
        self.start = self.end - dt.timedelta(days=7)
        self.example = {"title": "Demo", "provider": "rss:Demo", "source": "Demo", "url": "https://example.org",
                        "kind": "official", "published_at": self.end.isoformat(), "category": "news"}

    def pool(self, rows, recent=None):
        return news_pool.build_pool(rows, recent or set(), self.start, self.end, fetch_news.normalize_url)

    def test_rss_utc_and_mixed_news_filter(self):
        xml = """<rss><channel>
        <item><title>新AI模型上线</title><link>/news/1</link>
        <pubDate>Sun, 27 Dec 2026 20:00:00 +0800</pubDate><description><![CDATA[<p>样例</p>]]></description></item>
        <item><title>Train launch</title><link>/train</link><pubDate>2026-12-26</pubDate></item>
        <item><title>AI stale</title><link>/old</link><pubDate>2026-12-20T11:59:59Z</pubDate></item>
        <item><title>Claude future</title><link>/next</link><pubDate>2026-12-27T12:00:01Z</pubDate></item>
        <item><title>DeepSeek</title><link>/no-date</link></item>
        </channel></rss>""".encode()
        rows = news_pool.parse_feed(xml, "Demo", "https://example.org/feed", "zh_media", True, self.start, self.end)
        self.assertEqual([r["url"] for r in rows], ["https://example.org/news/1"])
        self.assertEqual(rows[0]["published_at"], self.end.isoformat())
        self.assertEqual(rows[0]["summary"], "样例")

    def test_atom_with_compression_and_invalid_feed(self):
        xml = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Launch</title><link rel="self" href="/other"/><link href="https://example.org/launch"/>
          <updated>2026-12-25T12:00:00Z</updated><published>2026-12-20T12:00:00Z</published>
        </entry></feed>"""
        feeds = (("A", "https://example.org/feed", "official", False),
                 ("B", "https://example.org/broken", "official", False))
        def response(request, **kwargs):
            self.assertFalse(request.has_header("Authorization"))
            return io.BytesIO(gzip.compress(xml) if request.full_url.endswith("feed") else b"<bad<xml>")
        status = {}
        with patch.object(news_pool, "FEEDS", feeds), patch("urllib.request.build_opener") as opener:
            opener.return_value.open.side_effect = response
            rows = news_pool.fetch_feeds(self.start, self.end, status)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["published_at"], self.start.isoformat())
        self.assertEqual(rows[0]["url"], "https://example.org/launch")
        self.assertEqual(status["rss:B"], "error (ParseError)")

    def test_window_history_tracking_links_duplicate_titles_and_invalid_links(self):
        rows = [self.example, {**self.example, "url": "https://www.example.org/?utm_source=test"},
                {**self.example, "url": "https://old.org/post/"}, {**self.example, "url": "javascript:void(0)"},
                {**self.example, "published_at": "bad"}, {**self.example, "published_at": "2026-12-20"},
                {**self.example, "url": "https://a.org", "title": "Important news about a model"},
                {**self.example, "url": "https://b.org", "title": "Important NEWS about a model"}]
        result = self.pool(rows, {"https://old.org/post"})
        self.assertEqual(result["count"], 2)
        self.assertEqual(result["filtered"], {"duplicate": 2, "history": 1, "invalid": 1, "undated": 1, "outside_window": 1})
        self.assertEqual(result["skipped_recent_history"], 1)
        other = next(r for r in result["articles"] if r["url"] == "https://a.org")
        self.assertEqual(other["mentions"][0]["url"], "https://b.org")

    def test_full_numbered_list_and_markdown_escaping(self):
        rows = [{**self.example, "title": f"AI {i} | [demo]\nnext", "url": f"https://example.org/{i}"}
                for i in range(55)]
        result = self.pool(rows)
        self.assertEqual(result["count"], 55)
        self.assertEqual(result["selection_pool_size"], 24)
        self.assertEqual(result["selection_pool"], result["articles"][:24])
        md = news_pool.candidate_markdown(dict(result, hours=168, fetched_at=self.end.isoformat(), sources_status={}))
        self.assertEqual(md.count("](<https://example.org/"), 55)
        self.assertIn(r"AI 0 \| \[demo\] next", md)
        self.assertIn("| 55 |", md)

    def test_public_only_end_to_end_without_primary_or_legacy_http(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(fetch_news, "fetch_primary_ai_news") as primary, \
                patch.object(fetch_news, "http_get_text") as legacy, patch.object(fetch_news, "public_json", return_value={}), \
                patch.object(fetch_news, "fetch_feeds", side_effect=lambda start, end, status:
                             [{**self.example, "published_at": start.isoformat()}]):
            out, md = Path(temp) / "raw.json", Path(temp) / "list.md"
            with patch.object(sys, "argv", ["fetch_news", "--public-only", "--out", str(out), "--candidates-out", str(md),
                                           "--history", str(Path(temp) / "history.json")]), \
                    patch.object(fetch_news, "configure_stdio"), patch("builtins.print"):
                self.assertEqual(fetch_news.main(), 0)
            primary.assert_not_called()
            legacy.assert_not_called()
            data = json.loads(out.read_text(encoding="utf8"))
            self.assertEqual(data["count"], 1)
            self.assertIn("| 01 |", md.read_text(encoding="utf8"))

    def test_primary_failure_or_abundance_does_not_suppress_requested_feeds(self):
        args = Namespace(hours=168, language="zh", public_only=False, with_fallbacks=True, min_items=10,
                         history=Path("unset-history.json"), dedup_days=21)
        with patch.object(fetch_news, "fetch_primary_ai_news", side_effect=[TimeoutError("private details"),
                     ([self.example] * 12, "ok")]), patch.object(fetch_news, "load_history", return_value=[]), \
                patch.object(fetch_news, "fetch_feeds", return_value=[]) as feeds, \
                patch.object(fetch_news, "public_json", side_effect=TimeoutError()):
            result = fetch_news.collect_weekly(args)
            self.assertEqual(result["sources_status"]["ai-news-skill"], "error (TimeoutError)")
            self.assertTrue(result["sources_status"]["hn-fallback"].startswith("error"))
            self.assertEqual(result["count"], 0)
            fetch_news.collect_weekly(args)
            self.assertEqual(feeds.call_count, 2)

    def test_weekly_and_deep_forward_flags_and_record_both_files(self):
        for mode, anonymous in (("weekly", True), ("deep", True), ("weekly", False)):
            with self.subTest(mode=mode, anonymous=anonymous), tempfile.TemporaryDirectory() as temp:
                options = ["--public-only"] if anonymous else []
                args = cli.build_parser().parse_args(["init", "--mode", mode, "--hours", "48", *options])
                folder, run = manifest.create_run(args.mode, public_only=args.public_only,
                                                  hours=args.hours, output_root=Path(temp))
                intake = manifest.next_stage(run)
                for rel in (*intake["outputs"], "news_board.html", "news_guide.json", "news_candidates.md"):
                    (folder / rel).write_text("fixture", encoding="utf8")
                with patch("runtime.news_board.intake", return_value={"events":[]}), \
                        patch.object(commands, "_run_logged", return_value=folder / "intake.log") as logged:
                    paths, _ = commands.run_command_stage(run, folder, intake)
                argv = logged.call_args.args[2]
                self.assertEqual([p.name for p in paths], intake["outputs"])
                self.assertIn("--with-fallbacks", argv)
                self.assertEqual("--public-only" in argv, anonymous)
                self.assertEqual(argv[argv.index("--hours") + 1], "48")
                self.assertEqual(argv[argv.index("--candidates-out") + 1], str(folder / "news_candidates.md"))

    def test_empty_pool_fails_without_reporting_success(self):
        with patch.object(fetch_news, "fetch_feeds", return_value=[]), \
                patch.object(fetch_news, "public_json", side_effect=TimeoutError()), \
                patch.object(fetch_news, "load_history", return_value=[]), \
                patch.object(sys, "argv", ["fetch_news", "--public-only"]), \
                patch.object(fetch_news, "configure_stdio"), patch("builtins.print") as output:
            self.assertEqual(fetch_news.main(), 1)
            data = json.loads(output.call_args.args[0])
            self.assertEqual(data["selection_pool"], [])
            self.assertEqual(data["count"], 0)
            self.assertIn("TimeoutError", data["sources_status"]["github-fallback"])

    def test_legacy_inputs_keep_fingerprint_and_anonymous_mode_invalidates(self):
        inputs = {"mode": "weekly", "hours": 168}
        old = manifest.sha256_json({k: inputs.get(k) for k in manifest.CORE_INPUT_KEYS})
        self.assertEqual(old, manifest.core_inputs_hash({"inputs": inputs}))
        self.assertNotEqual(old, manifest.core_inputs_hash({"inputs": dict(inputs, public_only=True)}))

    def test_legacy_intake_keeps_article_contract_without_event_or_heat_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder, run = manifest.create_run("weekly", output_root=Path(tmp), public_only=True)
            stage = manifest.next_stage(run)
            stage["outputs"] = ["raw_pulse.json", "news_candidates.md"]
            for filename in stage["outputs"]:
                (folder / filename).write_text("fixture", encoding="utf8")
            with patch.object(commands, "_run_logged", return_value=folder/"intake.log"), \
                    patch("runtime.news_board.intake", side_effect=AssertionError):
                paths, _ = commands.run_command_stage(run, folder, stage)
            self.assertEqual([p.name for p in paths], stage["outputs"])
            self.assertFalse((folder/"news_events.json").exists())


if __name__ == "__main__":
    unittest.main()
