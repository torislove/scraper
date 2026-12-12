import os
import sys

# No third-party binaries are downloaded anymore: the proprietary gmapBulk
# engine (server/src/engines/gmapBulk + server/python/gmap_rpc.py via the TLS
# sidecar) is the sole Google Maps engine, and scraperpanda is launched by
# dev.js when SCRAPERPANDA_CDP_URL is configured.

# Verify Python tools
try:
    import primp
    import curl_cffi
    import scrapling
    import botasaurus
    print("Python engines ready: primp, curl_cffi, scrapling, botasaurus")
except Exception as e:
    print(f"Python tool verification error: {e}", file=sys.stderr)
    sys.exit(1)
