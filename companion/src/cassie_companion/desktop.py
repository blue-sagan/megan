from __future__ import annotations

import os
import subprocess
import webbrowser
from pathlib import Path
from urllib.parse import urlparse

ALLOWED_APPS = {
    "calculator": "calc.exe",
    "notepad": "notepad.exe",
    "paint": "mspaint.exe",
    "file_explorer": "explorer.exe",
}
TEXT_EXTENSIONS = {
    ".txt", ".md", ".csv", ".json", ".py", ".js", ".ts", ".html",
    ".css", ".log", ".yaml", ".yml", ".xml", ".toml", ".ini",
}
BLOCKED_PARTS = {
    ".ssh", ".aws", ".azure", ".gnupg", ".config", ".git", ".docker", ".kube",
    ".terraform", "appdata", "credentials", "secrets", "passwords", "password",
    "token", "tokens", "api_key", "apikey", "private_key", "privatekey",
}
BLOCKED_SUFFIXES = {".env", ".pem", ".key", ".p12", ".pfx", ".kdbx"}
MAX_READ_BYTES = 256 * 1024
MAX_WRITE_BYTES = 1024 * 1024


def _allowed_roots() -> list[Path]:
    configured = os.getenv("CASSIE_ALLOWED_PATHS", "").strip()
    if configured:
        candidates = [Path(part).expanduser() for part in configured.split(os.pathsep) if part.strip()]
    else:
        home = Path.home()
        candidates = [home / name for name in ("Documents", "Downloads", "Desktop")]

    roots = []
    for candidate in candidates:
        resolved = candidate.resolve(strict=False)
        if resolved.exists() and resolved.is_dir():
            roots.append(resolved)
    return roots


def resolve_user_path(raw_path: str) -> Path:
    if not isinstance(raw_path, str) or not raw_path.strip():
        raise ValueError("A file or folder path is required.")
    candidate = Path(raw_path).expanduser().resolve(strict=False)
    for root in _allowed_roots():
        try:
            candidate.relative_to(root)
            return candidate
        except ValueError:
            continue
    raise PermissionError(
        "That path is outside the folders allowed for Jarvis. Configure CASSIE_ALLOWED_PATHS first."
    )


def _reject_sensitive_path(path: Path) -> None:
    parts = {part.lower() for part in path.parts}
    sensitive_markers = ("credential", "secret", "password", "token", "api_key", "apikey", "private_key", "privatekey", "access_key", "client_secret")
    if parts.intersection(BLOCKED_PARTS) or path.name.lower().startswith(".env") or any(marker in part for part in parts for marker in sensitive_markers):
        raise PermissionError("Access to credential and hidden configuration files is blocked.")
    if path.suffix.lower() in BLOCKED_SUFFIXES:
        raise PermissionError("This file type is blocked by the local file safety policy.")


def execute_tool(name: str, arguments: dict) -> dict:
    if not isinstance(arguments, dict):
        raise ValueError("Tool arguments must be an object.")

    if name == "open_app":
        app_name = arguments.get("app")
        executable = ALLOWED_APPS.get(app_name)
        if not executable:
            raise ValueError("That application is not on Jarvis's allowlist.")
        if os.name != "nt":
            raise OSError("Opening Windows applications is available only on Windows.")
        subprocess.Popen([executable], shell=False, close_fds=True)
        return {"status": "opened", "app": app_name}

    if name == "open_url":
        url = arguments.get("url")
        if not isinstance(url, str):
            raise ValueError("A URL is required.")
        parsed = urlparse(url.strip())
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Only normal HTTP or HTTPS web addresses can be opened.")
        opened = webbrowser.open(url.strip(), new=2)
        if not opened:
            raise RuntimeError("The default browser did not accept the open request.")
        return {"status": "opened", "url": url.strip()}

    if name == "list_directory":
        path = resolve_user_path(arguments.get("path", ""))
        _reject_sensitive_path(path)
        if not path.is_dir():
            raise NotADirectoryError("The selected path is not a directory.")
        entries = []
        for item in sorted(path.iterdir(), key=lambda entry: (not entry.is_dir(), entry.name.lower())):
            if item.name.startswith("."):
                continue
            try:
                _reject_sensitive_path(item)
            except PermissionError:
                continue
            entries.append({
                "name": item.name,
                "kind": "directory" if item.is_dir() else "file",
            })
            if len(entries) >= 100:
                break
        return {"path": str(path), "entries": entries, "truncated": len(entries) == 100}

    if name == "read_text_file":
        path = resolve_user_path(arguments.get("path", ""))
        _reject_sensitive_path(path)
        if path.suffix.lower() not in TEXT_EXTENSIONS:
            raise PermissionError("This file extension is not enabled for text reading.")
        if not path.is_file():
            raise FileNotFoundError("The requested file does not exist.")
        if path.stat().st_size > MAX_READ_BYTES:
            raise ValueError("The file is too large to read (maximum 256 KB).")
        return {"path": str(path), "content": path.read_text(encoding="utf-8")}

    if name == "create_text_file":
        path = resolve_user_path(arguments.get("path", ""))
        _reject_sensitive_path(path)
        if path.suffix.lower() not in TEXT_EXTENSIONS:
            raise PermissionError("Jarvis can create only approved text-file types.")
        content = arguments.get("content")
        if not isinstance(content, str):
            raise ValueError("File content must be text.")
        if len(content.encode("utf-8")) > MAX_WRITE_BYTES:
            raise ValueError("The new file is too large (maximum 1 MB).")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("x", encoding="utf-8", newline="") as output:
            output.write(content)
        return {"status": "created", "path": str(path)}

    raise ValueError("That desktop capability is not available.")
