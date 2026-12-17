"""Auth and HTTP helpers for the isolated ShopLite fixture."""
import base64, binascii, hashlib, hmac, json, os, sqlite3, time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from flask import jsonify, request

SECRET = os.environ.get("JWT_SECRET", "shoplite-local-fixture-signing-key-not-for-production").encode()
WORKER_KEY = os.environ.get("WORKER_KEY", "shoplite-local-fixture-worker").encode()

class Problem(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code = status, code

def problem_response(error):
    return jsonify(error={"code": error.code, "message": str(error)}), error.status

def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

@contextmanager
def connect(component):
    path = Path(os.environ.get("STATE_DIR", ".state"))
    path.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path / f"{component}.sqlite3", timeout=10)
    con.row_factory = sqlite3.Row
    try:
        with con:
            yield con
    finally:
        con.close()

def payload():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise Problem(400, "INVALID_BODY", "Expected a JSON object")
    return data

def bounded(key, default, maximum):
    try:
        result = int(request.args.get(key, default))
        if not 1 <= result <= maximum:
            raise ValueError
        return result
    except ValueError:
        raise Problem(400, "INVALID_QUERY", f"{key} must be between 1 and {maximum}") from None

def paging():
    return bounded("page", 1, 100000), bounded("limit", 20, 100)

def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

def decode(value):
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))

def issue(account):
    header = b64(b'{"alg":"HS256","typ":"JWT"}')
    issued = int(time.time())
    claims = b64(json.dumps({
        "sub": account["id"], "userId": account["id"], "email": account["email"],
        "role": account["role"], "iat": issued, "exp": issued + 3600
    }, separators=(",", ":")).encode())
    token = f"{header}.{claims}"
    return f"{token}.{b64(hmac.digest(SECRET, token.encode(), hashlib.sha256))}"

def user(admin=False):
    scheme, sep, token = request.headers.get("Authorization", "").partition(" ")
    try:
        if scheme.lower() != "bearer" or not sep:
            raise ValueError
        header, claims, mac = token.split(".")
        message = f"{header}.{claims}".encode()
        if not hmac.compare_digest(decode(mac), hmac.digest(SECRET, message, hashlib.sha256)):
            raise ValueError
        if json.loads(decode(header)).get("alg") != "HS256":
            raise ValueError
        record = json.loads(decode(claims))
        if not isinstance(record["sub"], str) or record["role"] not in ("customer", "admin") or record["exp"] <= time.time():
            raise ValueError
    except (ValueError, KeyError, TypeError, AttributeError, binascii.Error) as err:
        raise Problem(401, "UNAUTHORIZED", "Sign in with a valid token") from err
    if admin and record["role"] != "admin":
        raise Problem(403, "FORBIDDEN", "Administrator required")
    return record

def worker():
    actual = request.headers.get("X-ShopLite-Worker-Key", "").encode()
    if not hmac.compare_digest(actual, WORKER_KEY):
        raise Problem(403, "FORBIDDEN", "Fixture worker credential required")

def text_field(source, key, maximum=200, minimum=1):
    value = source.get(key)
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        raise Problem(400, "INVALID_BODY", f"{key} must contain {minimum}–{maximum} characters")
    return value.strip()

def number(source, key, minimum, maximum=100_000_000):
    value = source.get(key)
    if type(value) is not int or not minimum <= value <= maximum:
        raise Problem(400, "INVALID_BODY", f"{key} must be an integer between {minimum} and {maximum}")
    return value

