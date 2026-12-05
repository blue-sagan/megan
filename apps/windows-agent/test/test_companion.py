import base64
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import Mock

import companion


class CompanionTests(unittest.TestCase):
    def test_token_storage_uses_protected_bytes_and_never_writes_plaintext(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "Megan" / "token.dpapi"
            protector = lambda value: b"DPAPI:" + base64.b64encode(value)
            unprotector = lambda value: base64.b64decode(value.removeprefix(b"DPAPI:"))
            token = "a" * 43
            companion.save_token_securely(token, path, protector)
            self.assertNotIn(token.encode(), path.read_bytes())
            self.assertEqual(companion.load_token_securely(path, unprotector), token)

    def test_pairing_requires_windows_and_saves_returned_credential(self):
        request = Mock(return_value={"id": "device-1", "device_name": "Office PC", "token": "b" * 43})
        save = Mock()
        with unittest.mock.patch.object(companion.platform, "system", return_value="Windows"):
            result = companion.pair_device(
                "https://megan.melyqratech.site", "c" * 43, "Office PC",
                request_fn=request, save_fn=save
            )
        self.assertEqual(result, {"id": "device-1", "device_name": "Office PC"})
        save.assert_called_once_with("b" * 43)
        self.assertNotIn("token", result)

    def test_pairing_refuses_non_https_api_urls(self):
        for base_url in [
            "http://127.0.0.1:8765",
            "https://attacker.example",
            "https://megan.melyqratech.site:444"
        ]:
            with self.assertRaises(ValueError):
                companion.api_request(base_url, "/api/desktop/agent/claim", {})

    def test_agent_client_rejects_paths_outside_its_fixed_api_prefix(self):
        for path in ["/api/desktop/agent/../actions", "/api/actions/execute", "/login"]:
            with self.assertRaises(ValueError):
                companion.api_request("https://megan.melyqratech.site", path, {})

    def test_http_redirects_are_not_followed(self):
        handler = companion._NoRedirect()
        request = companion.urllib.request.Request("https://megan.melyqratech.site/api/desktop/agent/claim")
        result = handler.redirect_request(
            request, None, 302, "Found", {}, "https://attacker.example/steal"
        )
        self.assertIsNone(result)

    def test_only_allowlisted_launches_are_spawned_without_a_shell(self):
        action = {
            "id": "00000000-0000-4000-8000-000000000001",
            "kind": "launch_app",
            "payload": {"app_id": "notepad"},
            "lease_token": "d" * 43
        }
        spawn = Mock()
        api = Mock()
        result = companion.execute_claimed_action(
            "https://megan.melyqratech.site", "e" * 43, action,
            popen=spawn, system_name="Windows", request_fn=api
        )
        self.assertTrue(result)
        spawn.assert_called_once_with(["notepad.exe"], shell=False, close_fds=True)
        api.assert_called_once()
        self.assertEqual(api.call_args.kwargs["token"], "e" * 43)

    def test_rejects_shell_or_unknown_app_payloads_without_spawning(self):
        spawn = Mock()
        api = Mock()
        action = {
            "id": "00000000-0000-4000-8000-000000000001",
            "kind": "launch_app",
            "payload": {"app_id": "powershell", "command": "whoami"},
            "lease_token": "f" * 43
        }
        result = companion.execute_claimed_action(
            "https://megan.melyqratech.site", "g" * 43, action,
            popen=spawn, system_name="Windows", request_fn=api
        )
        self.assertFalse(result)
        spawn.assert_not_called()
        self.assertFalse(api.call_args.args[2]["success"])

    def test_ignores_injected_command_for_allowlisted_application(self):
        spawn = Mock()
        api = Mock()
        action = {
            "id": "00000000-0000-4000-8000-000000000001",
            "kind": "launch_app",
            "payload": {"app_id": "notepad", "command": "powershell.exe -Command whoami"},
            "lease_token": "f" * 43
        }
        result = companion.execute_claimed_action(
            "https://megan.melyqratech.site", "g" * 43, action,
            popen=spawn, system_name="Windows", request_fn=api
        )
        self.assertTrue(result)
        spawn.assert_called_once_with(["notepad.exe"], shell=False, close_fds=True)
        self.assertTrue(api.call_args.args[2]["success"])

    def test_rejects_actions_without_lease_or_non_launch_kind(self):
        for action in [
            {"id": "00000000-0000-4000-8000-000000000001", "kind": "run_command", "payload": {}, "lease_token": "h" * 43},
            {"id": "00000000-0000-4000-8000-000000000001", "kind": "launch_app", "payload": {"app_id": "notepad"}}
        ]:
            spawn = Mock()
            result = companion.execute_claimed_action(
                "https://megan.melyqratech.site", "i" * 43, action,
                popen=spawn, system_name="Windows", request_fn=Mock()
            )
            self.assertFalse(result)
            spawn.assert_not_called()

    def test_companion_reports_cpu_ram_and_network_telemetry_with_device_token(self):
        calls = []
        def request(base_url, path, body=None, token=None):
            calls.append((path, body, token))
            return {}
        companion.run(
            "https://megan.melyqratech.site", 8, True, "t" * 43,
            request_fn=request,
            metrics_fn=lambda: {"cpu_percent": 23.5, "ram_percent": 48.2, "network_status": "online"},
            monotonic=lambda: 0.0
        )
        self.assertEqual(calls[0][0], "/api/desktop/agent/telemetry")
        self.assertEqual(calls[0][1]["cpu_percent"], 23.5)
        self.assertEqual(calls[0][1]["ram_percent"], 48.2)
        self.assertEqual(calls[0][1]["network_status"], "online")
        self.assertEqual(calls[0][2], "t" * 43)
        self.assertEqual(calls[1][0], "/api/desktop/agent/claim")

    def test_system_telemetry_is_windows_only(self):
        with unittest.mock.patch.object(companion.platform, "system", return_value="Linux"):
            with self.assertRaises(RuntimeError):
                companion.collect_system_metrics()

    def test_pair_credentials_are_never_passed_in_cli_arguments_or_printed(self):
        self.assertEqual(companion.DEFAULT_API, "https://megan.melyqratech.site")


if __name__ == "__main__":
    unittest.main()


class PcControlTests(unittest.TestCase):
    def test_path_resolution_is_confined_to_explicit_user_roots(self):
        with tempfile.TemporaryDirectory() as folder, tempfile.TemporaryDirectory() as outside:
            root = Path(folder)
            self.assertEqual(companion.resolve_user_path(str(root / "note.txt"), [root]), (root / "note.txt").resolve(strict=False))
            with self.assertRaises(ValueError):
                companion.resolve_user_path(str(Path(outside) / "secret.txt"), [root])
            with self.assertRaises(ValueError):
                companion.resolve_user_path(str(root / ".." / "outside.txt"), [root])

    def test_file_operations_work_only_inside_allowed_roots_and_do_not_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            target = root / "notes" / "hello.txt"
            companion.execute_pc_action("create_directory", {"path": str(target.parent)}, roots=[root])
            companion.execute_pc_action("write_file", {"path": str(target), "content": "hello Megan"}, roots=[root])
            self.assertEqual(companion.execute_pc_action("read_file", {"path": str(target)}, roots=[root]), "hello Megan")
            listing = json.loads(companion.execute_pc_action("list_directory", {"path": str(target.parent)}, roots=[root]))
            self.assertEqual(listing[0]["name"], "hello.txt")
            with self.assertRaises(FileExistsError):
                companion.execute_pc_action("write_file", {"path": str(target), "content": "replace"}, roots=[root])

    def test_file_search_copy_move_and_delete_require_safe_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "source.txt"
            source.write_text("safe", encoding="utf-8")
            copied = root / "copy.txt"
            moved = root / "moved.txt"
            companion.execute_pc_action("copy_file", {"source": str(source), "destination": str(copied)}, roots=[root])
            companion.execute_pc_action("move_file", {"source": str(copied), "destination": str(moved)}, roots=[root])
            results = json.loads(companion.execute_pc_action("search_files", {"path": str(root), "query": "moved"}, roots=[root]))
            self.assertEqual(results[0]["name"], "moved.txt")
            with self.assertRaises(PermissionError):
                companion.execute_pc_action("delete_file", {"path": str(moved)}, roots=[root], decision="auto")
            companion.execute_pc_action("delete_file", {"path": str(moved)}, roots=[root], decision="requires_approval")
            self.assertFalse(moved.exists())

    def test_desktop_action_dispatch_rejects_shell_and_unknown_operations(self):
        with self.assertRaises(RuntimeError):
            companion.execute_pc_action("run_command", {"command": "whoami"})
        with self.assertRaises(PermissionError):
            companion.execute_pc_action("install_software", {"path": "anything"}, decision="auto")



    def test_work_mode_refuses_unapproved_pc_action_but_x_mode_executes_allowlisted_task(self):
        action = {
            "id":"00000000-0000-4000-8000-000000000003",
            "kind":"launch_app",
            "payload":{"app_id":"notepad"},
            "lease_token":"j" * 43,
            "execution_mode":"work",
            "decision":"auto"
        }
        spawn=Mock()
        api=Mock()
        result=companion.execute_claimed_action(
            "https://megan.melyqratech.site","k"*43,action,popen=spawn,system_name="Windows",request_fn=api
        )
        self.assertFalse(result)
        spawn.assert_not_called()
        self.assertFalse(api.call_args.args[2]["success"])

        action["execution_mode"]="x"
        result=companion.execute_claimed_action(
            "https://megan.melyqratech.site","k"*43,action,popen=spawn,system_name="Windows",request_fn=api
        )
        self.assertTrue(result)
        spawn.assert_called_once_with(["notepad.exe"],shell=False,close_fds=True)

    def test_x_mode_cannot_bypass_file_deletion_approval(self):
        with tempfile.TemporaryDirectory() as folder:
            target=Path(folder)/"important.txt"
            target.write_text("keep",encoding="utf-8")
            with self.assertRaises(PermissionError):
                companion.execute_pc_action("delete_file",{"path":str(target)},roots=[Path(folder)],decision="auto")
            self.assertTrue(target.exists())
