import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import indexer


def chat(prompt, **extra):
    return dict(first_prompt=prompt, **extra)


class AgentPromptLineage(unittest.TestCase):
    def run_index(self, index):
        indexer.reconcile_agent_prompt_lineage(index)
        indexer.resolve_lineage(index)
        return index

    def test_known_parent_nests(self):
        index = self.run_index({
            "claude-aaaaaaaa-1111": chat("hello"),
            "codex-c1": chat("Claude: parent_provider=Claude parent_session_id=aaaaaaaa-1111 target_provider=Codex"),
        })
        self.assertEqual(index["codex-c1"]["parent_key"], "claude-aaaaaaaa-1111")
        self.assertTrue(index["codex-c1"]["is_child"])

    def test_unknown_parent_is_hidden_without_edge(self):
        index = self.run_index({"codex-c1": chat("Codex: parent_provider=Codex target_provider=Claude")})
        self.assertTrue(index["codex-c1"]["is_child"])
        self.assertNotIn("parent_key", index["codex-c1"])

    def test_cross_provider_headers_nest_under_known_parents(self):
        index = self.run_index({
            "claude-aaaaaaaa-1111": chat("Human prompt"),
            "codex-bbbbbbbb-2222": chat("Human prompt"),
            "codex-child": chat("[Claude->Codex] parent_session_id=aaaaaaaa-1111\nInvestigate."),
            "claude-child": chat("[Codex->Claude] parent_session_id=bbbbbbbb-2222\nInvestigate."),
        })
        self.assertTrue(index["codex-child"]["is_child"])
        self.assertEqual(index["codex-child"]["parent_key"], "claude-aaaaaaaa-1111")
        self.assertTrue(index["claude-child"]["is_child"])
        self.assertEqual(index["claude-child"]["parent_key"], "codex-bbbbbbbb-2222")

    def test_cross_provider_header_without_parent_is_hidden(self):
        index = self.run_index({"codex-child": chat("[Claude->Codex]\nInvestigate.")})
        self.assertTrue(index["codex-child"]["is_child"])
        self.assertNotIn("parent_key", index["codex-child"])

    def test_native_lineage_and_explicit_visibility_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "visible_agent_sessions.json").write_text(json.dumps(["codex-visible"]))
            with patch.object(indexer, "DATA", directory):
                index = self.run_index({
                    "codex-visible": chat("[Claude->Codex] parent_session_id=aaaaaaaa-1111"),
                    "codex-native": chat("[Claude->Codex]", parent_key="claude-original", is_child=True,
                                         lineage_source="codex_session_meta"),
                    "human": chat("Please discuss [Claude->Codex] labels."),
                })
        self.assertFalse(index["codex-visible"].get("is_child"))
        self.assertEqual(index["codex-native"]["parent_key"], "claude-original")
        self.assertEqual(index["codex-native"]["lineage_source"], "codex_session_meta")
        self.assertFalse(index["human"].get("is_child"))

    def test_human_prompt_and_native_lineage_untouched(self):
        index = self.run_index({
            "a": chat("Codex : This is open in another app"),
            "b": chat("Claude: x", parent_key="claude-z", is_child=True, lineage_source="codex_session_meta"),
        })
        self.assertFalse(index["a"].get("is_child"))
        self.assertEqual(index["b"]["lineage_source"], "codex_session_meta")


if __name__ == "__main__":
    unittest.main()
