"""Import synthetic demo data only. Does not verify, approve or pay an invoice."""

import argparse

from .config import Settings
from .main import create_app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", default=".env")
    args = parser.parse_args()
    settings = Settings(_env_file=args.env_file)
    if settings.mode != "demo":
        raise SystemExit("Demo seed is disabled in live mode")
    app = create_app(settings)
    try:
        print(app.state.sync.run())
    finally:
        app.state.jinius.close()
        if app.state.llm:
            app.state.llm.close()
        if app.state.boc.client:
            app.state.boc.client.close()
        app.state.engine.dispose()


if __name__ == "__main__":
    main()
