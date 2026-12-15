"""High-signal credential patterns refused by the Markdown persona export.

Kept deliberately narrow so normal prose, code snippets, and project names do
not trigger false alarms. Matches return only the pattern name -- never the
matched substring -- so a caller can refuse export without echoing the secret.
"""
import re
from typing import Optional

PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("mygist_token", re.compile(r"\bmg_[A-Za-z0-9_-]{24,}\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("github_pat", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    ("openai_or_anthropic_key", re.compile(r"\bsk-(?:ant-api\d+-|proj-)?[A-Za-z0-9_-]{20,}\b")),
    ("stripe_key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("private_key_header", re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----")),
)


def match_secret(text: str) -> Optional[str]:
    """Return the first matching pattern name, or None if no pattern matches."""
    if not isinstance(text, str) or not text:
        return None
    for name, pattern in PATTERNS:
        if pattern.search(text):
            return name
    return None
