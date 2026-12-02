import unittest

from app.policy import ActionKind, classify_action, PermissionDecision


class PolicyTests(unittest.TestCase):
    def test_read_only_work_is_automatic(self):
        decision = classify_action(ActionKind.SUMMARIZE_REVIEWS)
        self.assertEqual(decision, PermissionDecision.AUTO)

    def test_external_communication_requires_approval(self):
        for kind in (ActionKind.SEND_MESSAGE, ActionKind.PUBLISH_POST, ActionKind.REPLY_REVIEW):
            with self.subTest(kind=kind):
                self.assertEqual(classify_action(kind), PermissionDecision.REQUIRES_APPROVAL)

    def test_local_file_changes_require_approval(self):
        self.assertEqual(
            classify_action(ActionKind.EDIT_FILE),
            PermissionDecision.REQUIRES_APPROVAL,
        )

    def test_dangerous_actions_are_blocked_even_if_requested(self):
        for kind in (ActionKind.DELETE_ACCOUNT, ActionKind.CHANGE_PASSWORD, ActionKind.TRANSFER_MONEY):
            with self.subTest(kind=kind):
                self.assertEqual(classify_action(kind), PermissionDecision.BLOCKED)

    def test_unknown_action_is_blocked(self):
        self.assertEqual(classify_action("run_arbitrary_shell"), PermissionDecision.BLOCKED)


if __name__ == "__main__":
    unittest.main()
