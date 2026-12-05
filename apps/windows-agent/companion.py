"""Megan Windows companion: executes only human-approved, allowlisted app launches."""

from __future__ import annotations

import argparse
import ctypes
import getpass
import json
import os
import platform
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from ctypes import wintypes
from pathlib import Path
from urllib.parse import urlparse

APP_COMMANDS = {
    "notepad": ["notepad.exe"],
    "calculator": ["calc.exe"],
    "explorer": ["explorer.exe"],
    "vscode": ["code"],
}
DEFAULT_API = "https://megan.melyqratech.site"
MAX_POLL_SECONDS = 60


def _dpapi_blob(data: bytes):
    class DATA_BLOB(ctypes.Structure):
        _fields_ = [
            ("cbData", wintypes.DWORD),
            ("pbData", ctypes.POINTER(ctypes.c_ubyte)),
        ]

    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    blob = DATA_BLOB(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    return DATA_BLOB, blob, buffer


def protect_for_current_user(value: bytes) -> bytes:
    if platform.system() != "Windows":
        raise RuntimeError("Windows DPAPI is available only on Windows.")
    data_blob, source, source_buffer = _dpapi_blob(value)
    output = data_blob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(data_blob), wintypes.LPCWSTR, ctypes.POINTER(data_blob),
        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(data_blob)
    ]
    crypt32.CryptProtectData.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    if not crypt32.CryptProtectData(
        ctypes.byref(source), "Megan Windows companion credential",
        None, None, None, 0, ctypes.byref(output)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(output.pbData, output.cbData)
    finally:
        kernel32.LocalFree(output.pbData)
        del source_buffer


def unprotect_for_current_user(value: bytes) -> bytes:
    if platform.system() != "Windows":
        raise RuntimeError("Windows DPAPI is available only on Windows.")
    data_blob, source, source_buffer = _dpapi_blob(value)
    output = data_blob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(data_blob), ctypes.POINTER(wintypes.LPWSTR),
        ctypes.POINTER(data_blob), ctypes.c_void_p, ctypes.c_void_p,
        wintypes.DWORD, ctypes.POINTER(data_blob)
    ]
    crypt32.CryptUnprotectData.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    if not crypt32.CryptUnprotectData(
        ctypes.byref(source), None, None, None, None, 0, ctypes.byref(output)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(output.pbData, output.cbData)
    finally:
        kernel32.LocalFree(output.pbData)
        del source_buffer


def credential_path() -> Path:
    root = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    return root / "Megan" / "agent-token.dpapi"


def save_token_securely(token: str, path: Path | None = None, protector=protect_for_current_user) -> None:
    if not isinstance(token, str) or len(token) < 40 or len(token) > 64:
        raise ValueError("The paired device credential is invalid.")
    destination = path or credential_path()
    destination.parent.mkdir(parents=True, exist_ok=True)
    protected = protector(token.encode("utf-8"))
    handle, temporary = tempfile.mkstemp(prefix="megan-agent-", dir=str(destination.parent))
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(protected)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def load_token_securely(path: Path | None = None, unprotector=unprotect_for_current_user) -> str | None:
    source = path or credential_path()
    try:
        protected = source.read_bytes()
    except FileNotFoundError:
        return None
    token = unprotector(protected).decode("utf-8")
    if not 40 <= len(token) <= 64:
        raise RuntimeError("The saved Megan device credential is damaged. Re-pair this device.")
    return token


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def api_request(
    base_url: str, path: str, body: dict | None = None, token: str | None = None,
    timeout: int = 8, opener=None
) -> dict | None:
    parsed = urlparse(base_url)
    if (
        parsed.scheme != "https"
        or parsed.hostname != "megan.melyqratech.site"
        or parsed.port not in (None, 443)
        or parsed.username
        or parsed.password
    ):
        raise ValueError("The Windows companion connects only to https://megan.melyqratech.site.")
    if not isinstance(path, str) or not path.startswith("/api/desktop/agent/") or ".." in path:
        raise ValueError("The Windows companion request path is not allowed.")
    data = json.dumps(body).encode("utf-8") if body is not None else b"{}"
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(
        f"{base_url.rstrip('/')}{path}", data=data, headers=headers, method="POST"
    )
    if opener is None:
        opener = urllib.request.build_opener(_NoRedirect()).open
    with opener(request, timeout=timeout) as response:
        raw = response.read()
        return json.loads(raw.decode("utf-8")) if raw else None


def _windows_cpu_percent(sample_interval: float = 0.25) -> float:
    class FILETIME(ctypes.Structure):
        _fields_ = [("dwLowDateTime", wintypes.DWORD), ("dwHighDateTime", wintypes.DWORD)]

    def read_times():
        idle, kernel, user = FILETIME(), FILETIME(), FILETIME()
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetSystemTimes.argtypes = [
            ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME)
        ]
        kernel32.GetSystemTimes.restype = wintypes.BOOL
        if not kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
            raise ctypes.WinError(ctypes.get_last_error())
        def value(item):
            return (item.dwHighDateTime << 32) | item.dwLowDateTime
        return value(idle), value(kernel), value(user)

    before = read_times()
    time.sleep(max(0.05, min(1.0, float(sample_interval))))
    after = read_times()
    idle_delta = max(0, after[0] - before[0])
    total_delta = max(0, (after[1] - before[1]) + (after[2] - before[2]))
    if total_delta <= 0:
        return 0.0
    return round(max(0.0, min(100.0, 100.0 * (1.0 - idle_delta / total_delta))), 1)


def _windows_ram_percent() -> float:
    class MEMORYSTATUSEX(ctypes.Structure):
        _fields_ = [
            ("dwLength", wintypes.DWORD),
            ("dwMemoryLoad", wintypes.DWORD),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    status = MEMORYSTATUSEX()
    status.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(MEMORYSTATUSEX)]
    kernel32.GlobalMemoryStatusEx.restype = wintypes.BOOL
    if not kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise ctypes.WinError(ctypes.get_last_error())
    return round(max(0.0, min(100.0, float(status.dwMemoryLoad))), 1)


def collect_system_metrics() -> dict:
    if platform.system() != "Windows":
        raise RuntimeError("Windows system telemetry is available only on Windows.")
    try:
        with socket.create_connection(("megan.melyqratech.site", 443), timeout=2):
            network_status = "online"
    except OSError:
        network_status = "offline"
    return {
        "cpu_percent": _windows_cpu_percent(),
        "ram_percent": _windows_ram_percent(),
        "network_status": network_status,
    }


def pair_device(
    base_url: str, pairing_code: str, device_name: str,
    request_fn=api_request, save_fn=save_token_securely
) -> dict:
    if platform.system() != "Windows":
        raise RuntimeError("Pair the Megan Windows companion from a Windows computer.")
    response = request_fn(
        base_url, "/api/desktop/agent/pair",
        {"pairing_code": pairing_code.strip(), "device_name": device_name}
    ) or {}
    token = response.get("token")
    if not isinstance(token, str):
        raise RuntimeError("Megan did not return a device credential. Generate a new pairing code.")
    save_fn(token)
    return {"id": response.get("id"), "device_name": response.get("device_name")}


def execute_claimed_action(
    base_url: str, token: str, action: dict, popen=subprocess.Popen,
    system_name: str | None = None, which=shutil.which, request_fn=api_request
) -> bool:
    success = False
    result = ""
    action_id = action.get("id")
    lease_token = action.get("lease_token")
    try:
        if (system_name or platform.system()) != "Windows":
            raise RuntimeError("The Megan Windows companion must run on Windows.")
        if action.get("kind") != "launch_app":
            raise RuntimeError("Refusing an action type outside the Windows app-launch allowlist.")
        app_id = (action.get("payload") or {}).get("app_id")
        command = APP_COMMANDS.get(app_id)
        if not command:
            raise RuntimeError("The requested application is not on the allowlist.")
        if app_id == "vscode" and which(command[0]) is None:
            raise RuntimeError("Visual Studio Code command 'code' was not found on PATH.")
        if not isinstance(action_id, str) or not isinstance(lease_token, str):
            raise RuntimeError("The approved action is missing its execution lease.")
        popen(command, shell=False, close_fds=True)
        success = True
        result = f"Started allowlisted application: {app_id}."
    except (OSError, RuntimeError) as error:
        result = str(error)

    if isinstance(action_id, str) and isinstance(lease_token, str):
        request_fn(
            base_url, f"/api/desktop/agent/result/{action_id}",
            {"lease_token": lease_token, "success": success, "result": result or "No result returned."},
            token=token
        )
    print(result)
    return success


def run(
    base_url: str, poll_seconds: int, once: bool, token: str,
    request_fn=api_request, sleep=time.sleep, metrics_fn=collect_system_metrics,
    monotonic=time.monotonic
) -> None:
    print("Megan Windows companion connected.")
    print("Allowed actions: approved launches of Notepad, Calculator, File Explorer and VS Code.")
    print("No shell commands, file operations or unattended actions are enabled.")
    last_telemetry = -30.0
    while True:
        try:
            if monotonic() - last_telemetry >= 30:
                try:
                    request_fn(base_url, "/api/desktop/agent/telemetry", metrics_fn(), token=token)
                except Exception as telemetry_error:
                    print(f"Device telemetry update unavailable: {telemetry_error}")
                last_telemetry = monotonic()
            response = request_fn(base_url, "/api/desktop/agent/claim", {}, token=token) or {}
            action = response.get("action")
            if action:
                execute_claimed_action(base_url, token, action, request_fn=request_fn)
            elif once:
                print("No approved Windows app-launch task is waiting.")
                return
            else:
                sleep(max(3, min(MAX_POLL_SECONDS, int(poll_seconds))))
        except urllib.error.HTTPError as error:
            if error.code == 401:
                raise RuntimeError("This paired Windows device was revoked or its credential expired. Re-pair it in Megan.") from error
            if once:
                raise
            print(f"Megan returned HTTP {error.code}; retrying.")
            sleep(max(3, min(MAX_POLL_SECONDS, int(poll_seconds))))
        except urllib.error.URLError as error:
            print(f"Megan is temporarily unreachable: {error}")
            if once:
                raise
            sleep(max(3, min(MAX_POLL_SECONDS, int(poll_seconds))))


def main() -> None:
    parser = argparse.ArgumentParser(description="Secure Megan Windows companion")
    parser.add_argument("--api", default=DEFAULT_API, help="Megan HTTPS service URL")
    parser.add_argument("--pair", action="store_true", help="Pair this Windows device with a one-time code")
    parser.add_argument("--device-name", default=socket.gethostname(), help="Friendly name shown in Megan")
    parser.add_argument("--poll-seconds", type=int, default=8)
    parser.add_argument("--once", action="store_true", help="Check for one approved action, then exit")
    args = parser.parse_args()
    if args.pair:
        code = getpass.getpass("Paste the one-time pairing code from Megan: ")
        paired = pair_device(args.api, code, args.device_name)
        print(f"Paired as {paired.get('device_name') or args.device_name}. Credential saved using Windows DPAPI.")
    token = load_token_securely()
    if not token:
        raise SystemExit("This device is not paired. Open Megan → Connections → Windows Companion, generate a pairing code, then run Megan-Windows-Companion.exe --pair.")
    run(args.api, args.poll_seconds, args.once, token)


if __name__ == "__main__":
    main()
