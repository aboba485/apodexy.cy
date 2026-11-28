"""Use native trusted roots without disabling hostname/certificate verification."""

import os
import ssl

import truststore


def verified_context():
    context = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    if path := os.environ.get("SSL_CERT_FILE"):
        context.load_verify_locations(cafile=path)
    return context
