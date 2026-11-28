"""Smart Nicosia (Nokia IOC) read-only sensor API client."""

from .client import (
    SmartNicosiaError,
    get_alarms,
    get_attributes,
    get_history,
    get_latest,
    get_pickups,
    is_fresh,
    last_seen,
    list_devices,
)

__all__ = [
    "SmartNicosiaError",
    "get_alarms",
    "get_attributes",
    "get_history",
    "get_latest",
    "get_pickups",
    "is_fresh",
    "last_seen",
    "list_devices",
]
