"""Validate this plugin's layout; not a replacement for Claude's validator."""
import json
import re
from pathlib import Path

def validate(root: Path) -> None:
    marketplace = json.loads((root / ".claude-plugin/marketplace.json").read_text())
    assert marketplace["name"] == "triapp-marketplace"
    assert marketplace["owner"]["name"]
    entries = [x for x in marketplace["plugins"] if x["name"] == "trinity-omni"]
    assert len(entries) == 1
    source = entries[0]["source"]
    assert source.startswith("./") and ".." not in Path(source).parts
    plugin = (root / source).resolve()
    assert plugin.is_relative_to(root.resolve())
    manifest = json.loads((plugin / ".claude-plugin/plugin.json").read_text())
    assert manifest["name"] == entries[0]["name"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"])
    # This package is intentionally instructions-only, no preapproved tools,
    # active hooks, external servers, monitors or automatic code execution.
    assert set(manifest) <= {"name", "version", "description", "author"}
    assert set(entries[0]) <= {"name", "source", "description"}
    expected = {
        "master-audit", "engineering", "integration-wiring", "agent-intelligence",
        "commercial-lifecycle", "gohighlevel", "model-optimizer",
        "creative-distribution", "mobile-office", "data-security",
        "workflow-recovery", "sandbox-certify", "resume"
    }
    files = sorted((plugin / "skills").glob("*/SKILL.md"))
    assert {f.parent.name for f in files} == expected
    readme = (plugin / "README.md").read_text()
    for f in files:
        content = f.read_text()
        assert content.startswith("---\n")
        front = content.split("---\n", 2)[1]
        fields = dict(line.split(": ", 1) for line in front.splitlines())
        assert set(fields) == {"name", "description", "disable-model-invocation"}
        assert fields["name"] == f.parent.name and json.loads(fields["description"])
        assert fields["disable-model-invocation"] == "true"
        assert "/trinity-omni:" + f.parent.name in readme
        refs = re.findall(r"\$\{CLAUDE_PLUGIN_ROOT\}/([^\x60\s]+)", content)
        assert "references/operating-protocol.md" in refs
        for ref in refs:
            target = (plugin / ref).resolve()
            assert target.is_relative_to(plugin) and target.is_file(), ref
    assert not any((plugin / x).exists() for x in [
        "hooks", ".mcp.json", ".lsp.json", "monitors", "bin", "workflows"
    ])

if __name__ == "__main__":
    validate(Path(__file__).resolve().parents[3])
    print("PASS: marketplace, plugin manifest, 13 manually invoked skills, and local references")
