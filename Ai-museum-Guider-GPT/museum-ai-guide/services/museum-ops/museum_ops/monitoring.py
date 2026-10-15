from __future__ import annotations

import math
import time
from collections.abc import Callable
from urllib.parse import urlparse

import httpx


def validate_endpoint(url: str) -> None:
    parsed = urlparse(url)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path != "/health"
        or parsed.scheme == "http"
        and parsed.hostname not in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("configured /health endpoint required; remote HTTP forbidden")


def probe(url: str, *, transport: httpx.BaseTransport | None = None) -> dict:
    validate_endpoint(url)
    started = time.monotonic()
    try:
        with (
            httpx.Client(timeout=2, trust_env=False, follow_redirects=False, transport=transport) as client,
            client.stream("GET", url) as response,
        ):
            body = bytearray()
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > 16384:
                    raise ValueError("health response too large")
            import json

            value = json.loads(body)
            healthy = response.status_code == 200 and isinstance(value, dict) and value.get("status") == "ok"
        return {
            "healthy": healthy,
            "elapsed_ms": round((time.monotonic() - started) * 1000, 3),
            "scope": "http-process-liveness",
        }
    except (httpx.HTTPError, ValueError):
        return {
            "healthy": False,
            "elapsed_ms": round((time.monotonic() - started) * 1000, 3),
            "scope": "http-process-liveness",
        }


class Watchdog:
    """Bounded admission for operator-approved restarts; no default side effects."""

    def __init__(self, failures: int = 3, cooldown_seconds: int = 60, max_attempts: int = 3):
        if not 1 <= failures <= 20 or not 10 <= cooldown_seconds <= 3600 or not 1 <= max_attempts <= 10:
            raise ValueError("invalid restart policy")
        self.threshold, self.cooldown, self.maximum = failures, cooldown_seconds, max_attempts
        self.failures = 0
        self.attempts = 0
        self.last_attempt: float | None = None
        self.last_clock = -math.inf

    def observe(self, healthy: bool, now: float) -> str:
        if not math.isfinite(now) or now < self.last_clock:
            raise ValueError("invalid monotonic clock")
        self.last_clock = now
        if healthy:
            self.failures = 0
            return "healthy"
        self.failures += 1
        if self.attempts >= self.maximum:
            return "manual_intervention"
        if self.failures < self.threshold or self.last_attempt is not None and now - self.last_attempt < self.cooldown:
            return "wait"
        self.attempts += 1
        self.last_attempt = now
        return "restart_admitted"


def soak(
    endpoints: dict[str, str],
    duration_seconds: float = 259200,
    interval_seconds: float = 30,
    *,
    check: Callable[[str], dict] = probe,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
) -> dict:
    if (
        not endpoints
        or not math.isfinite(duration_seconds)
        or not 0 < duration_seconds <= 604800
        or not math.isfinite(interval_seconds)
        or not 1 <= interval_seconds <= 60
    ):
        raise ValueError("invalid soak configuration")
    for endpoint in endpoints.values():
        validate_endpoint(endpoint)
    start = clock()
    counts = {name: {"checks": 0, "failures": 0, "max_latency_ms": 0.0} for name in endpoints}
    interrupted = False
    try:
        while True:
            for name, endpoint in endpoints.items():
                result = check(endpoint)
                item = counts[name]
                item["checks"] += 1
                item["failures"] += not result["healthy"]
                item["max_latency_ms"] = max(item["max_latency_ms"], result["elapsed_ms"])
            remaining = duration_seconds - (clock() - start)
            if remaining <= 0:
                break
            sleep(min(interval_seconds, remaining))
    except KeyboardInterrupt:
        interrupted = True
    elapsed = clock() - start
    return {
        "schema": "museum-soak/0.1",
        "target_seconds": duration_seconds,
        "elapsed_seconds": elapsed,
        "completed": not interrupted and elapsed >= duration_seconds,
        "interrupted": interrupted,
        "services": counts,
        "all_checks_healthy": all(item["failures"] == 0 for item in counts.values()),
        "scope": "HTTP liveness only; not voice/avatar load or device soak",
    }
