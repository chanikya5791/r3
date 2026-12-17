# ShopLite Catalog API (r3)

Source-only fixture service. Run with Python 3.11+ and Flask.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
PORT=3003 STATE_DIR="$PWD/.state" .venv/bin/python -m app.main
```

Defaults listen on loopback. Use a fresh STATE_DIR to reset fixture data; do not reuse unrelated service state. Point the cross-repo synthetic clients at these services. See openapi.yaml. Configure matching JWT_SECRET in Users, Catalog and Orders. The default signing key and demo accounts are intentionally public and must not be deployed.

The worker uses X-ShopLite-Worker-Key for reservation/release, timeline append and summary publication. A reservation is transactional for all lines and idempotent for identical retries; a failed reservation does not decrement any item. Seeds: SKU-1 (1299 cents, 40 units) and SKU-2 (2499 cents, 30 units). SQLite supports standalone business-fixture tests; production durability or multi-process deployment is not claimed.

