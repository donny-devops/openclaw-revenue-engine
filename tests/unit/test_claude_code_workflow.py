import re
from pathlib import Path


def test_weekly_self_tune_grants_oidc_permission():
    workflow = (
        Path(__file__).resolve().parents[2] / ".github/workflows/claude-code.yml"
    ).read_text()
    job = re.search(
        r"(?ms)^  weekly-prompt-self-tune:\n(.*?)(?=^  [\w-]+:|\Z)", workflow
    )
    assert job is not None
    permissions = re.search(
        r"(?ms)^    permissions:\n(.*?)(?=^    \S|\Z)", job.group(1)
    )
    assert permissions is not None
    assert re.search(r"(?m)^      id-token: write\s*$", permissions.group(1))
