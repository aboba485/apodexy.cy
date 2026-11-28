"""Import synthetic demo data only. Does not verify, approve or pay an invoice."""

from .config import Settings
from .main import create_app


def main():
    settings = Settings()
    if settings.mode != "demo":
        raise SystemExit("Demo seed is disabled in live mode")
    app = create_app(settings)
    try:
        print(app.state.sync.run())
    finally:
        app.state.jinius.close()
        app.state.engine.dispose()


if __name__ == "__main__":
    main()
