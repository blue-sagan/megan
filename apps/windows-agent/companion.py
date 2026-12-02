"""Melyqra Windows companion: executes approved, allowlisted app launches only."""

from __future__ import annotations

import argparse
import json
import platform
import shutil
import subprocess
import time
import urllib.error
import urllib.request
import uuid

APP_COMMANDS = {
    "notepad": ["notepad.exe"],
    "calculator": ["calc.exe"],
    "explorer": ["explorer.exe"],
    "vscode": ["code"],
}


def api_request(base_url: str, path: str, body: dict | None = None) -> dict | None:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(
        f"{base_url.rstrip('/')}{path}",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST" if body is not None else "GET",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        raw = response.read()
        return json.loads(raw.decode("utf-8")) if raw else None


def execute_claimed_action(base_url: str, agent_id: str, action: dict) -> bool:
    success = False
    result = ""
    try:
        if platform.system() != "Windows":
            raise RuntimeError("The Melyqra desktop companion must run on Windows.")
        if action.get("kind") != "launch_app":
            raise RuntimeError("Refusing an action type outside the Windows companion allowlist.")

        app_id = (action.get("payload") or {}).get("app_id")
        command = APP_COMMANDS.get(app_id)
        if not command:
            raise RuntimeError("The requested application is not on the allowlist.")
        if app_id == "vscode" and shutil.which(command[0]) is None:
            raise RuntimeError("Visual Studio Code command 'code' was not found on PATH.")

        subprocess.Popen(command, shell=False, close_fds=True)
        success = True
        result = f"Started allowlisted application: {app_id}."
    except (OSError, RuntimeError) as error:
        result = str(error)

    api_request(
        base_url,
        f"/api/agent/result/{action['id']}",
        {"agent_id": agent_id, "success": success, "result": result or "No result returned."},
    )
    print(result)
    return success


def run(base_url: str, poll_seconds: int, once: bool) -> None:
    agent_id = f"windows-{uuid.uuid4().hex[:12]}"
    print("Melyqra Windows companion started.")
    print("Allowed action: launch an allowlisted app after your approval. Ctrl+C to stop.")
    while True:
        try:
            action = api_request(base_url, "/api/agent/claim", {"agent_id": agent_id})
            if action:
                execute_claimed_action(base_url, agent_id, action)
            elif once:
                print("No approved app-launch task is waiting.")
                return
            else:
                time.sleep(max(3, poll_seconds))
        except urllib.error.URLError as error:
            print(f"Melyqra API is unreachable: {error}")
            if once:
                raise
            time.sleep(max(3, poll_seconds))


def main() -> None:
    parser = argparse.ArgumentParser(description="Melyqra Windows desktop companion")
    parser.add_argument("--api", default="http://127.0.0.1:8765", help="Local Melyqra API URL")
    parser.add_argument("--poll-seconds", type=int, default=8)
    parser.add_argument("--once", action="store_true", help="Check for one approved action, then exit")
    args = parser.parse_args()
    run(args.api, args.poll_seconds, args.once)


if __name__ == "__main__":
    main()
