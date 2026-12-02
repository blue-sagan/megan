import tempfile
import unittest
from pathlib import Path

from app.store import save_memory, list_memories, delete_memory


class MemoryStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp_dir.name) / "memory.sqlite3")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_save_and_retrieve_memory(self):
        saved = save_memory(self.db_path, "preference", "Prefers concise answers")
        memories = list_memories(self.db_path)

        self.assertEqual(saved["content"], "Prefers concise answers")
        self.assertEqual(len(memories), 1)
        self.assertEqual(memories[0]["category"], "preference")

    def test_delete_memory(self):
        saved = save_memory(self.db_path, "fact", "Test memory")
        self.assertTrue(delete_memory(self.db_path, saved["id"]))
        self.assertEqual(list_memories(self.db_path), [])


if __name__ == "__main__":
    unittest.main()
