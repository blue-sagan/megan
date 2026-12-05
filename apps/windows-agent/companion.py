"""Megan Windows companion: executes only human-approved, allowlisted app launches."""

from __future__ import annotations

import argparse
import ctypes
import getpass
import json
import os
import platform
import re
import shutil
import socket
import struct
import webbrowser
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
    "edge": ["msedge.exe"],
    "chrome": ["chrome.exe"],
    "word": ["winword.exe"],
    "excel": ["excel.exe"],
    "powerpoint": ["powerpnt.exe"],
    "outlook": ["outlook.exe"],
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




def default_user_roots() -> list[Path]:
    home = Path.home()
    names = ("Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos")
    return [(home / name).resolve(strict=False) for name in names]


def resolve_user_path(value: str, roots: list[Path] | None = None) -> Path:
    if not isinstance(value, str) or not value.strip() or len(value) > 2048:
        raise ValueError("A valid absolute path is required.")
    candidate = Path(value).expanduser()
    if not candidate.is_absolute():
        normalized = value.replace("/", "\\").lstrip("\\")
        first = normalized.split("\\", 1)[0].casefold()
        if first not in {"desktop", "documents", "downloads", "pictures", "music", "videos"}:
            raise ValueError("Use an absolute path or a path relative to Desktop, Documents, Downloads, Pictures, Music or Videos.")
        candidate = Path.home() / normalized
    resolved = candidate.resolve(strict=False)
    allowed = [Path(root).resolve(strict=False) for root in (roots or default_user_roots())]
    if not any(resolved == root or root in resolved.parents for root in allowed):
        raise ValueError("Megan can access only your Desktop, Documents, Downloads, Pictures, Music and Videos folders.")
    return resolved


def _send_unicode_text(value: str) -> None:
    if not isinstance(value, str) or len(value) > 2000:
        raise ValueError("Keyboard text must contain at most 2,000 characters.")
    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_void_p)]
    class INPUT_UNION(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT)]
    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("union", INPUT_UNION)]
    send = ctypes.windll.user32.SendInput
    for character in value:
        code = ord(character)
        for flags in (0x0004, 0x0004 | 0x0002):
            item = INPUT(type=1, union=INPUT_UNION(ki=KEYBDINPUT(0, code, flags, 0, None)))
            if send(1, ctypes.byref(item), ctypes.sizeof(INPUT)) != 1:
                raise ctypes.WinError(ctypes.get_last_error())


def _key_chord(keys: list[str]) -> None:
    allowed = {
        "ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B,
        "tab": 0x09, "enter": 0x0D, "esc": 0x1B, "space": 0x20,
        "a": 0x41, "c": 0x43, "v": 0x56, "x": 0x58, "z": 0x5A,
        "s": 0x53, "f": 0x46, "w": 0x57, "t": 0x54
    }
    normalized = [str(key).lower() for key in keys]
    if not 1 <= len(normalized) <= 3 or any(key not in allowed for key in normalized):
        raise ValueError("This keyboard shortcut is not on Megan's safe shortcut allowlist.")
    if len(set(normalized)) != len(normalized):
        raise ValueError("Duplicate shortcut keys are not allowed.")
    pressed = []
    try:
        for key in normalized:
            vk = allowed[key]
            ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
            pressed.append(vk)
    finally:
        for vk in reversed(pressed):
            ctypes.windll.user32.keybd_event(vk, 0, 2, 0)


def _mouse_action(kind: str, payload: dict) -> str:
    user32 = ctypes.windll.user32
    x = int(payload.get("x", -1))
    y = int(payload.get("y", -1))
    width, height = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
    if kind == "scroll_window":
        delta = int(payload.get("delta", 0))
        if not -1200 <= delta <= 1200:
            raise ValueError("Scroll delta must be between -1200 and 1200.")
        user32.mouse_event(0x0800, 0, 0, delta, 0)
        return "Scrolled the active window."
    if not (0 <= x < width and 0 <= y < height):
        raise ValueError("Mouse coordinates are outside the current screen.")
    user32.SetCursorPos(x, y)
    if kind == "mouse_click":
        button = payload.get("button", "left")
        flags = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}
        if button not in flags:
            raise ValueError("Choose left, right or middle mouse button.")
        user32.mouse_event(flags[button][0], 0, 0, 0, 0)
        user32.mouse_event(flags[button][1], 0, 0, 0, 0)
        return "Clicked the " + button + " mouse button."
    raise RuntimeError("Unsupported mouse operation.")


def _capture_screenshot(roots: list[Path] | None = None) -> str:
    if platform.system() != "Windows":
        raise RuntimeError("Screen capture is available only on Windows.")
    user32, gdi32 = ctypes.windll.user32, ctypes.windll.gdi32
    user32.GetDC.argtypes = [ctypes.c_void_p]
    user32.GetDC.restype = ctypes.c_void_p
    user32.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    user32.ReleaseDC.restype = ctypes.c_int
    gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
    gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi32.CreateCompatibleBitmap.restype = ctypes.c_void_p
    gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.SelectObject.restype = ctypes.c_void_p
    gdi32.BitBlt.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
    gdi32.BitBlt.restype = ctypes.c_int
    gdi32.GetDIBits.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
    width, height = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
    if width <= 0 or height <= 0 or width * height > 33_177_600:
        raise RuntimeError("The current screen dimensions are not supported.")
    screen = user32.GetDC(0)
    memory = gdi32.CreateCompatibleDC(screen)
    bitmap = gdi32.CreateCompatibleBitmap(screen, width, height)
    previous = gdi32.SelectObject(memory, bitmap)
    try:
        if not gdi32.BitBlt(memory, 0, 0, width, height, screen, 0, 0, 0x00CC0020):
            raise ctypes.WinError(ctypes.get_last_error())
        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD), ("biWidth", ctypes.c_long), ("biHeight", ctypes.c_long),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", ctypes.c_long),
                ("biYPelsPerMeter", ctypes.c_long), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)
            ]
        class BITMAPINFO(ctypes.Structure):
            _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]
        info = BITMAPINFO()
        info.bmiHeader = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), width, height, 1, 32, 0, 0, 0, 0, 0, 0)
        pixel_size = width * height * 4
        pixels = (ctypes.c_ubyte * pixel_size)()
        lines = gdi32.GetDIBits(memory, bitmap, 0, height, ctypes.cast(pixels, ctypes.c_void_p), ctypes.byref(info), 0)
        if lines != height:
            raise RuntimeError("Windows could not capture the complete screen.")
        folder = resolve_user_path(str(Path.home() / "Pictures" / "Megan"), roots)
        folder.mkdir(parents=True, exist_ok=True)
        filename = "Screenshot-" + time.strftime("%Y%m%d-%H%M%S") + ".bmp"
        target = resolve_user_path(str(folder / filename), roots)
        header = struct.pack("<2sIHHI", b"BM", 54 + pixel_size, 0, 0, 54)
        dib = struct.pack("<IiiHHIIiiII", 40, width, height, 1, 32, 0, pixel_size, 0, 0, 0, 0)
        target.write_bytes(header + dib + bytes(pixels))
        return "Saved screen capture to " + str(target) + "."
    finally:
        gdi32.SelectObject(memory, previous)
        gdi32.DeleteObject(bitmap)
        gdi32.DeleteDC(memory)
        user32.ReleaseDC(0, screen)


def execute_pc_action(
    kind: str, payload: dict, roots: list[Path] | None = None,
    decision: str = "auto", popen=subprocess.Popen
) -> str:
    if not isinstance(payload, dict):
        raise ValueError("Windows action payload must be an object.")
    if kind in {"delete_file", "close_window", "overwrite_file", "install_software", "change_system_settings", "shutdown_pc"} and decision != "requires_approval":
        raise PermissionError("This sensitive Windows operation requires explicit approval.")
    if kind == "launch_app":
        app_id = payload.get("app_id")
        command = APP_COMMANDS.get(app_id)
        if not command:
            raise RuntimeError("The requested application is not on the allowlist.")
        popen(command, shell=False, close_fds=True)
        return "Started allowlisted application: " + app_id + "."
    if kind == "open_url":
        url = payload.get("url")
        parsed = urlparse(url) if isinstance(url, str) else None
        if not parsed or parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Only valid HTTP and HTTPS URLs can be opened.")
        webbrowser.open(url, new=2)
        return "Opened " + parsed.hostname + " in the default browser."
    if kind == "take_screenshot":
        return _capture_screenshot(roots)
    if kind == "get_system_info":
        return json.dumps({"computer": socket.gethostname(), "user": getpass.getuser(), "platform": platform.platform(), "metrics": collect_system_metrics()})
    if kind in {"list_directory", "search_files", "read_file", "create_directory", "write_file", "copy_file", "move_file", "delete_file"}:
        if kind in {"copy_file", "move_file"}:
            source = resolve_user_path(payload.get("source"), roots)
            destination = resolve_user_path(payload.get("destination"), roots)
            if not source.is_file():
                raise FileNotFoundError("The source file does not exist.")
            if destination.exists():
                raise FileExistsError("The destination already exists; Megan will not overwrite it.")
            destination.parent.mkdir(parents=True, exist_ok=True)
            if kind == "copy_file":
                shutil.copy2(source, destination)
                return "Copied " + source.name + " to " + destination.name + "."
            shutil.move(str(source), str(destination))
            return "Moved " + source.name + " to " + destination.name + "."
        path = resolve_user_path(payload.get("path"), roots)
        if kind == "list_directory":
            if not path.is_dir():
                raise NotADirectoryError("The requested folder does not exist.")
            items = []
            for item in sorted(path.iterdir(), key=lambda entry: (not entry.is_dir(), entry.name.lower()))[:100]:
                try:
                    items.append({"name": item.name, "is_directory": item.is_dir(), "size": item.stat().st_size if item.is_file() else None})
                except OSError:
                    continue
            return json.dumps(items, ensure_ascii=False)
        if kind == "search_files":
            if not path.is_dir():
                raise NotADirectoryError("The search folder does not exist.")
            query = payload.get("query")
            if not isinstance(query, str) or not query.strip() or len(query) > 120:
                raise ValueError("Provide a search phrase of 1 to 120 characters.")
            matches = []
            visited_directories = 0
            for current, directories, files in os.walk(path):
                visited_directories += 1
                if visited_directories > 2000:
                    break
                directories[:] = [name for name in directories if not name.startswith(".")][:100]
                for name in files:
                    if query.casefold() in name.casefold():
                        matches.append({"name": name, "path": str(Path(current) / name)})
                        if len(matches) >= 100:
                            break
                if len(matches) >= 100:
                    break
            return json.dumps(matches, ensure_ascii=False)
        if kind == "read_file":
            if not path.is_file():
                raise FileNotFoundError("The requested file does not exist.")
            if path.stat().st_size > 1_048_576:
                raise ValueError("Files larger than 1 MB are not read into Megan chat.")
            return path.read_text(encoding="utf-8")
        if kind == "create_directory":
            path.mkdir(parents=True, exist_ok=False)
            return "Created folder " + path.name + "."
        if kind == "write_file":
            content = payload.get("content")
            if not isinstance(content, str) or len(content.encode("utf-8")) > 1_048_576:
                raise ValueError("New text files are limited to 1 MB.")
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("x", encoding="utf-8", newline="") as stream:
                stream.write(content)
            return "Created " + path.name + ". Existing files are never overwritten by this action."
        if kind == "delete_file":
            if not path.is_file():
                raise ValueError("Only individual files can be deleted; folders are never recursively deleted.")
            path.unlink()
            return "Deleted file " + path.name + " after approval."
    if kind == "keyboard_type":
        _send_unicode_text(payload.get("text", ""))
        return "Typed the requested text into the focused window."
    if kind == "keyboard_shortcut":
        _key_chord(payload.get("keys", []))
        return "Sent the allowlisted keyboard shortcut."
    if kind in {"mouse_click", "scroll_window"}:
        return _mouse_action(kind, payload)
    if kind in {"focus_window", "close_window"}:
        title = payload.get("title")
        if not isinstance(title, str) or not title.strip() or len(title) > 120:
            raise ValueError("Provide a window title of 1 to 120 characters.")
        user32 = ctypes.windll.user32
        matches = []
        enum_callback_type = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def collect(hwnd, _):
            length = user32.GetWindowTextLengthW(hwnd)
            if length:
                buffer = ctypes.create_unicode_buffer(min(length + 1, 512))
                user32.GetWindowTextW(hwnd, buffer, len(buffer))
                if title.casefold() in buffer.value.casefold() and user32.IsWindowVisible(hwnd):
                    matches.append(hwnd)
            return True
        callback = enum_callback_type(collect)
        user32.EnumWindows(callback, 0)
        if not matches:
            raise FileNotFoundError("No visible window matched that title.")
        if kind == "focus_window":
            user32.SetForegroundWindow(matches[0])
            return "Focused the requested window."
        user32.PostMessageW(matches[0], 0x0010, 0, 0)
        return "Requested the selected window to close."
    if kind == "set_volume":
        level = int(payload.get("level", -1))
        if not 0 <= level <= 100:
            raise ValueError("Volume must be between 0 and 100.")
        scalar = round((level / 100) * 0xFFFF)
        packed = scalar | (scalar << 16)
        result = ctypes.windll.winmm.waveOutSetVolume(None, packed)
        if result:
            raise RuntimeError("Windows could not change the master output volume.")
        return "Set Windows output volume to " + str(level) + "%."
    if kind == "get_audio_devices":
        return json.dumps({"output_device_count": ctypes.windll.winmm.waveOutGetNumDevs(), "input_device_count": ctypes.windll.winmm.waveInGetNumDevs()})
    if kind == "play_audio":
        audio = resolve_user_path(payload.get("path"), roots)
        if not audio.is_file() or audio.suffix.lower() not in {".wav", ".mid", ".midi"}:
            raise ValueError("Only WAV or MIDI files in your user folders can be played by this action.")
        import winsound
        winsound.PlaySound(str(audio), winsound.SND_FILENAME | winsound.SND_ASYNC)
        return "Started local audio playback."
    raise RuntimeError("This Windows operation is not supported by the paired companion.")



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
        if not isinstance(action_id, str) or not re.fullmatch(r"[a-f0-9-]{36}", action_id, re.IGNORECASE):
            raise RuntimeError("The Windows action is missing a valid server action ID.")
        if not isinstance(lease_token, str) or not 40 <= len(lease_token) <= 64:
            raise RuntimeError("The Windows action is missing its one-time execution lease.")
        kind = action.get("kind")
        mode = action.get("execution_mode", "work")
        decision = action.get("decision", "requires_approval")
        if mode not in ("x", "work"):
            raise RuntimeError("The device execution mode is invalid; refusing this action.")
        if mode == "work" and decision != "requires_approval":
            raise RuntimeError("Work Mode refuses actions that have not received explicit approval.")
        if mode == "x" and decision not in ("auto", "requires_approval"):
            raise RuntimeError("X-Mode received an invalid action decision.")
        result = execute_pc_action(kind, action.get("payload") or {}, decision=decision, popen=popen)
        success = True
    except (OSError, RuntimeError, ValueError, PermissionError) as error:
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
    print("Windows PC control is enabled for the selected X-Mode or Work Mode.")
    print("File access is confined to user folders; shell commands and arbitrary executables are blocked.")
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
                print("No eligible Windows operation is waiting.")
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
