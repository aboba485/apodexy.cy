class DomainError(Exception):
    def __init__(self, code: str, message: str, status: int = 409):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


class UpstreamError(Exception):
    """Ambiguous writes must be reconciled, never automatically sent again."""

    def __init__(self, message: str, *, ambiguous: bool = False, status: int | None = None):
        self.ambiguous, self.status = ambiguous, status
        super().__init__(message)
