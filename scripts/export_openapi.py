"""Export the actual application contract without creating a local database file."""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.config import Settings  # noqa: E402
from backend.main import create_app  # noqa: E402

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Fail if the committed schema is stale"
    )
    args = parser.parse_args()
    app = create_app(
        Settings(
            database_url="sqlite:///:memory:",
            mode="demo",
            smart_city_mode="demo",
            boc_mode="disabled",
            payment_executor="jinius",
            agent_llm_enabled=False,
            environment="development",
            demo_auth_enabled=True,
            auth_users_json="[]",
            _env_file=None,
        )
    )
    target = Path(__file__).resolve().parent.parent / "docs" / "openapi.json"
    content = json.dumps(app.openapi(), ensure_ascii=False, indent=2) + "\n"
    app.state.jinius.close()
    app.state.engine.dispose()
    if args.check:
        if not target.exists() or target.read_text(encoding="utf-8") != content:
            raise SystemExit("OpenAPI is stale; run python scripts/export_openapi.py")
        print("OpenAPI is up to date")
    else:
        target.write_text(content, encoding="utf-8")
        print(target)
