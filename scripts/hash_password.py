"""Create a server-side password hash without putting the password in argv or logs."""

import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.auth import password_hash  # noqa: E402

if __name__ == "__main__":
    password = getpass.getpass("Password: ")
    if len(password) < 12 or len(password) > 1024:
        raise SystemExit("Use a password between 12 and 1024 characters")
    if getpass.getpass("Confirm: ") != password:
        raise SystemExit("Passwords do not match")
    print(password_hash(password))
