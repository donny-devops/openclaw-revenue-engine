import re
from pathlib import Path


def test_weekly_self_tune_has_oidc_permission() -> None:
    workflow = (Path(__file__).resolve().parents[2] / ".github/workflows/claude-code.yml").read_text()
    job = re.search(
        r"(?ms)^  weekly-prompt-self-tune:\s*\n(.*?)(?=^  [\w-]+:|\Z)",
        workflow,
    )
    assert job is not None
    permissions = re.search(r"(?ms)^    permissions:\s*\n((?:^      .*\n)+)", job.group(1))
    assert permissions is not None
    assert re.search(r"(?m)^      id-token:\s*write\s*(?:#.*)?$", permissions.group(1))
