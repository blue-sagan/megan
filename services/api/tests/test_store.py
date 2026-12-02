import tempfile
import unittest
from pathlib import Path

from app.policy import ActionKind
from app.store import ActionStateError, approve_action, create_action, deny_action, get_action


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp_dir.name) / "test.sqlite3")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_external_action_starts_pending_approval_and_can_be_approved(self):
        action = create_action(self.db_path, ActionKind.SEND_MESSAGE, "Reply to customer", "Draft is ready")
        self.assertEqual(action["status"], "pending_approval")
        approved = approve_action(self.db_path, action["id"])
        self.assertEqual(approved["status"], "approved")

    def test_denied_action_cannot_be_approved(self):
        action = create_action(self.db_path, ActionKind.PUBLISH_POST, "Publish post", "Post copy")
        denied = deny_action(self.db_path, action["id"])
        self.assertEqual(denied["status"], "denied")
        with self.assertRaises(ActionStateError):
            approve_action(self.db_path, action["id"])

    def test_read_only_action_is_queued_automatically(self):
        action = create_action(self.db_path, ActionKind.SUMMARIZE_REVIEWS, "Summarize reviews", "Read-only summary")
        self.assertEqual(action["status"], "queued")

    def test_blocked_action_is_rejected(self):
        with self.assertRaises(PermissionError):
            create_action(self.db_path, ActionKind.TRANSFER_MONEY, "Transfer money", "Never execute")

    def test_unknown_action_is_rejected(self):
        with self.assertRaises(PermissionError):
            create_action(self.db_path, "arbitrary_shell", "Run shell", "No")

    def test_completed_actions_cannot_be_approved_again(self):
        action = create_action(self.db_path, ActionKind.LAUNCH_APP, "Open Notepad", "Open allowlisted app", {"app_id": "notepad"})
        approve_action(self.db_path, action["id"])
        from app.store import complete_action
        complete_action(self.db_path, action["id"], "Launched")
        with self.assertRaises(ActionStateError):
            approve_action(self.db_path, action["id"])
        self.assertEqual(get_action(self.db_path, action["id"])["status"], "completed")


if __name__ == "__main__":
    unittest.main()
