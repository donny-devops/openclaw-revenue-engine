import re
from pathlib import Path


def test_weekly_self_tune_has_oidc_permission() -> None:
    workflow = (
        Path(__file__).resolve().parents[2] / ".github/workflows/claude-code.yml"
    ).read_text()
    job = workflow.split("  weekly-prompt-self-tune:\n", 1)[1]
    job = re.split(r"^  [\w-]+:\s*$", job, maxsplit=1, flags=re.MULTILINE)[0]
    permissions = re.search(
        r"^    permissions:\s*\n((?:^      .*\n)+)", job, re.MULTILINE
    )

    assert permissions is not None
    assert re.search(r"^      id-token:\s*write\s*$", permissions.group(1), re.MULTILINE)
