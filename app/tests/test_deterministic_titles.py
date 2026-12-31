"""Every chat gets a succinct title from its first message without a model."""
import unittest

import enrich
import server
from enrich_fixture import Env

ORCH = ("Claude: parent_provider=Claude target_provider=Claude\n"
        "Read `~/.claude/output-styles/orchestrator.md` section 3 first.\n\n"
        "Goal: run the redesigned H2 test for the example-project project on the Remote cluster. More detail.")


class TitleFunctionTests(unittest.TestCase):
    def test_strips_caller_routing_reminders_commands_paths_fences(self):
        self.assertEqual(enrich.deterministic_title(ORCH), "Run the redesigned H2 test for the example-project project")
        self.assertEqual(enrich.deterministic_title("<system-reminder>ignore me</system-reminder>\n/review fix the login bug in /a/b.py now. Then more"),
                         "Fix the login bug")
        self.assertEqual(enrich.deterministic_title("```py\nx = 1\n```\nWhy is the tab title wrong"), "Why is the tab title wrong")
        self.assertEqual(enrich.deterministic_title("Read /tmp/x/brief.md first and follow it. Audit the setup of a pilot run."),
                         "Audit the setup of a pilot run")

    def test_generic_intro_setup_and_international_titles(self):
        self.assertEqual(enrich.deterministic_title("Hello. Could you please fix the clustered PDF viewer?"), "Fix the clustered PDF viewer")
        self.assertEqual(enrich.deterministic_title("请检查报价模型"), "请检查报价模型")
        self.assertEqual(enrich.deterministic_title("# AGENTS.md instructions\n<INSTRUCTIONS>private setup</INSTRUCTIONS>"), "")
        self.assertEqual(enrich.deterministic_title("Review /tmp/quoting.md"), "Review quoting.md")
        self.assertEqual(enrich.deterministic_title("I want to be able to reopen a saved tab group"), "Reopen a saved tab group")
        meta = {"task_title": "Restore pane selection", "title_seed": "New chat"}
        self.assertEqual(enrich.display_title("id", meta, "General discussion"), "Restore pane selection")
        self.assertEqual(enrich.display_title("id", meta, "General discussion", "My title"), "My title")

    def test_index_titles_first_actual_task_after_launcher_setup(self):
        import indexer
        turns = [{"role": "user", "text": "# AGENTS.md instructions\n<INSTRUCTIONS>Read setup</INSTRUCTIONS>"},
                 {"role": "assistant", "text": "Ready"},
                 {"role": "user", "text": "Could you restore the selected tab after reload?"}]
        chat = indexer.finish("codex", "fixture", __file__, "/tmp/test", "", "", turns, {}, "", "")
        chat["files_all"] = [__file__]
        meta = indexer.meta_of(chat)
        self.assertEqual(enrich.provisional(meta)["title"], "Restore the selected tab after reload")
        self.assertEqual(enrich.conversation_title("fixture", meta, {}, {}, {}), meta["task_title"])

    def test_model_labels_spend_prompt_budget_on_the_users_task(self):
        setup = "# AGENTS.md instructions\n<INSTRUCTIONS>private setup</INSTRUCTIONS>"
        turns = [{"role": "user", "text": setup}, {"role": "assistant", "text": "Ready"},
                 {"role": "user", "text": "Hello"}, {"role": "user", "text": "Compare demand models"}]
        excerpt = enrich.first_excerpt({"title_seed": setup}, {"turns": turns}, 200, 1)
        self.assertIn("Compare demand models", excerpt)
        self.assertNotIn("private setup", excerpt)
        self.assertEqual(enrich.delta_excerpt(turns, 0, 200), "U: Compare demand models")

    def test_first_pass_keeps_the_request_and_later_correction_in_budget(self):
        turns = [
            {"role": "user", "text": "Quoting study background " + "detail " * 130
             + "Compare quote duration by asset."},
            {"role": "assistant", "text": "Private assistant answer"},
            {"role": "user", "text": "Use the winter sample " + "detail " * 100
             + "更正：按波动率分组。"},
        ]
        excerpt = enrich.first_excerpt({"task_title": "Misleading old title"},
                                       {"turns": turns}, 300, 4)
        self.assertLessEqual(len(excerpt), 300)
        self.assertIn("Quoting study background", excerpt)
        self.assertIn("Compare quote duration by asset.", excerpt)
        self.assertIn("更正：按波动率分组。", excerpt)
        self.assertNotIn("Misleading old title", excerpt)
        self.assertNotIn("Private assistant answer", excerpt)

    def test_daily_pass_keeps_the_request_at_the_end_of_a_new_long_prompt(self):
        turns = [
            {"role": "user", "text": "Earlier request"},
            {"role": "assistant", "text": "Private assistant answer"},
            {"role": "user", "text": "About the quoting study " + "detail " * 90
             + "Please compare liquidations across venues."},
        ]
        excerpt = enrich.delta_excerpt(turns, 2, 120)
        self.assertLessEqual(len(excerpt), 120)
        self.assertIn("About the quoting study", excerpt)
        self.assertIn("Please compare liquidations across venues.", excerpt)
        self.assertNotIn("Earlier request", excerpt)
        self.assertNotIn("Private assistant answer", excerpt)

    def test_cap_on_word_boundary(self):
        t = enrich.deterministic_title("word " * 40)
        self.assertLessEqual(len(t), 60)
        self.assertTrue(t.endswith("word"))

    def test_empty_when_nothing_readable(self):
        self.assertEqual(enrich.deterministic_title("   "), "")
        self.assertEqual(enrich.deterministic_title("Claude: parent_provider=Claude target_provider=Codex"), "")

    def test_never_untitled(self):
        self.assertEqual(enrich.provisional({"cwd": "/w/proj", "first_prompt": ""})["title"], "Chat in proj")
        self.assertEqual(enrich.child_label({"cwd": "/w/proj", "first_prompt": ""})["title"], "Agent in proj")
        self.assertEqual(enrich.child_label({"first_prompt": ORCH})["title"], "Run the redesigned H2 test for the example-project project")
        self.assertEqual(enrich.child_label({"agent_label": "Native name", "first_prompt": ORCH})["title"], "Native name")

    def test_display_title_order_and_fallback(self):
        meta = {"first_prompt": ORCH}
        self.assertEqual(server.display_title("k", meta, manual="Mine", generated="Gen"), "Mine")
        self.assertEqual(server.display_title("k", {**meta, "desktop_title": "Desk"}, "Gen"), "Desk")
        self.assertEqual(server.display_title("k", meta, "Gen"), "Gen")
        self.assertEqual(server.display_title("k", meta), "Run the redesigned H2 test for the example-project project")
        self.assertEqual(server.display_title("k", {"first_prompt": ""}), "k")

    def test_older_handoff_title_uses_the_matching_indexed_source(self):
        index = {"codex-parent": {"id": "parent", "source": "codex", "title_seed": "Original chat"}}
        prompt = ("Continue work handed off from codex session parent.\n"
                  "Source Library key: codex-parent\nWorkspace: /tmp on mac\n")
        entry = {"first_prompt": prompt, "title_seed": "Continue work handed off"}
        self.assertEqual(enrich.conversation_title("codex-child", entry, index, {}, {}),
                         "Original chat (continued)")
        bogus = dict(entry, first_prompt=prompt.replace("session parent.", "session other."))
        self.assertEqual(enrich.conversation_title("codex-child", bogus, index, {}, {}),
                         "Continue work handed off")


class PipelineTests(unittest.TestCase):
    def test_deterministic_pass_titles_children_and_refreshes_provisional_only(self):
        with Env() as env:
            env.chat("kid", 1, is_child=True, first_prompt=ORCH)
            env.chat("new", 1, first_prompt="Why is the tab title wrong? Also other things")
            env.chat("done", 1)
            env.done = {"done": {"title": "Model title", "model": "m", "content_sig": "1:1:x"},
                        "new": {"title": "Why is the tab title wr", "provisional": True, "model": "deterministic"}}
            env.run("--children-only")
            self.assertEqual(env.done["kid"]["title"], "Run the redesigned H2 test for the example-project project")
            self.assertEqual(env.done["new"]["title"], "Why is the tab title wrong")
            self.assertTrue(env.done["new"]["provisional"])  # still waiting for the model label
            self.assertEqual(env.done["done"]["title"], "Model title")
            self.assertEqual(env.prompts, [])


if __name__ == "__main__":
    unittest.main()
