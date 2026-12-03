import unittest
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

    def test_human_prompt_and_native_lineage_untouched(self):
        index = self.run_index({
            "a": chat("Codex : This is open in another app"),
            "b": chat("Claude: x", parent_key="claude-z", is_child=True, lineage_source="codex_session_meta"),
        })
        self.assertFalse(index["a"].get("is_child"))
        self.assertEqual(index["b"]["lineage_source"], "codex_session_meta")


if __name__ == "__main__":
    unittest.main()
