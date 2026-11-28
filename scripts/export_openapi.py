"""Export the actual application contract without creating a local database file."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.config import Settings  # noqa: E402
from backend.main import create_app  # noqa: E402

if __name__ == "__main__":
    app = create_app(Settings(database_url="sqlite:///:memory:", _env_file=None))
    target = Path(__file__).resolve().parent.parent / "docs" / "openapi.json"
    target.write_text(
        json.dumps(app.openapi(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    app.state.jinius.close()
    app.state.engine.dispose()
    print(target)
