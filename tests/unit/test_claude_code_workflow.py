import re
from pathlib import Path


def test_weekly_self_tune_grants_oidc_permission():
    workflow = (
        Path(__file__).resolve().parents[2] / ".github/workflows/claude-code.yml"
    ).read_text()
    job = re.search(
        r"^  weekly-prompt-self-tune:\n(?:(?!^  [\w-]+:).*\n)*",
        workflow,
        re.MULTILINE,
    )
    assert job is not None
    permissions = re.search(
        r"^    permissions:\n((?:^      .*\n)+)", job.group(), re.MULTILINE
    )
    assert permissions is not None
    assert re.search(r"^      id-token: write\s*$", permissions.group(1), re.MULTILINE)
