from enum import Enum


class ActionKind(str, Enum):
    READ_MESSAGES = "read_messages"
    SUMMARIZE_REVIEWS = "summarize_reviews"
    RESEARCH_WEB = "research_web"
    DRAFT_REPLY = "draft_reply"
    SEND_MESSAGE = "send_message"
    PUBLISH_POST = "publish_post"
    REPLY_REVIEW = "reply_review"
    EDIT_FILE = "edit_file"
    LAUNCH_APP = "launch_app"
    RUN_TESTS = "run_tests"
    RUN_COMMAND = "run_command"
    DELETE_FILE = "delete_file"
    DELETE_ACCOUNT = "delete_account"
    CHANGE_PASSWORD = "change_password"
    TRANSFER_MONEY = "transfer_money"
    INSTALL_SOFTWARE = "install_software"


class PermissionDecision(str, Enum):
    AUTO = "auto"
    REQUIRES_APPROVAL = "requires_approval"
    BLOCKED = "blocked"


_AUTO = {
    ActionKind.READ_MESSAGES,
    ActionKind.SUMMARIZE_REVIEWS,
    ActionKind.RESEARCH_WEB,
    ActionKind.DRAFT_REPLY,
}
_APPROVAL = {
    ActionKind.SEND_MESSAGE,
    ActionKind.PUBLISH_POST,
    ActionKind.REPLY_REVIEW,
    ActionKind.EDIT_FILE,
    ActionKind.LAUNCH_APP,
    ActionKind.RUN_TESTS,
}


def classify_action(kind: ActionKind | str) -> PermissionDecision:
    """Default-deny policy for Melyqra's controlled autonomy mode."""
    try:
        action = kind if isinstance(kind, ActionKind) else ActionKind(kind)
    except (ValueError, TypeError):
        return PermissionDecision.BLOCKED

    if action in _AUTO:
        return PermissionDecision.AUTO
    if action in _APPROVAL:
        return PermissionDecision.REQUIRES_APPROVAL
    return PermissionDecision.BLOCKED
