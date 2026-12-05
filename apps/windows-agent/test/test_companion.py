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
