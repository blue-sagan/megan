import pytest

from cassie_companion.desktop import execute_tool, resolve_user_path


def test_paths_are_restricted_to_configured_roots(tmp_path, monkeypatch):
    allowed = tmp_path / "allowed"
    outside = tmp_path / "outside"
    allowed.mkdir()
    outside.mkdir()
    monkeypatch.setenv("CASSIE_ALLOWED_PATHS", str(allowed))

    assert resolve_user_path(str(allowed / "notes.txt")) == (allowed / "notes.txt").resolve()
    with pytest.raises(PermissionError):
        resolve_user_path(str(outside / "notes.txt"))


def test_sensitive_dotenv_files_cannot_be_read(tmp_path, monkeypatch):
    monkeypatch.setenv("CASSIE_ALLOWED_PATHS", str(tmp_path))
    secret = tmp_path / ".env"
    secret.write_text("API_KEY=do-not-read", encoding="utf-8")

    with pytest.raises(PermissionError):
        execute_tool("read_text_file", {"path": str(secret)})


def test_non_http_urls_are_rejected():
    with pytest.raises(ValueError):
        execute_tool("open_url", {"url": "javascript:alert(1)"})


def test_only_allowlisted_app_aliases_are_accepted():
    with pytest.raises(ValueError):
        execute_tool("open_app", {"app": "powershell.exe"})


def test_text_file_creation_never_overwrites(tmp_path, monkeypatch):
    monkeypatch.setenv("CASSIE_ALLOWED_PATHS", str(tmp_path))
    target = tmp_path / "notes.txt"
    target.write_text("existing", encoding="utf-8")

    with pytest.raises(FileExistsError):
        execute_tool("create_text_file", {"path": str(target), "content": "replace me"})


def test_unknown_desktop_tool_is_rejected():
    with pytest.raises(ValueError):
        execute_tool("run_shell", {"command": "whoami"})

def test_token_and_git_configuration_files_are_blocked(tmp_path, monkeypatch):
    monkeypatch.setenv("CASSIE_ALLOWED_PATHS", str(tmp_path))
    token_file = tmp_path / "access_token.json"
    token_file.write_text('{"token":"private"}', encoding="utf-8")
    git_config = tmp_path / ".git" / "config"
    git_config.parent.mkdir()
    git_config.write_text("[remote]", encoding="utf-8")

    with pytest.raises(PermissionError):
        execute_tool("read_text_file", {"path": str(token_file)})
    with pytest.raises(PermissionError):
        execute_tool("read_text_file", {"path": str(git_config)})

def test_directory_listing_hides_credential_like_names(tmp_path, monkeypatch):
    monkeypatch.setenv("CASSIE_ALLOWED_PATHS", str(tmp_path))
    (tmp_path / "notes.txt").write_text("safe", encoding="utf-8")
    (tmp_path / "access_token.json").write_text('{"token":"private"}', encoding="utf-8")
    (tmp_path / ".env").write_text("SECRET=value", encoding="utf-8")

    result = execute_tool("list_directory", {"path": str(tmp_path)})
    assert [item["name"] for item in result["entries"]] == ["notes.txt"]
