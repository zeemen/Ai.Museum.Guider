"""Private state store. Resolver commits state plus immutable history atomically."""

from __future__ import annotations

import copy
import json
import threading
import time
from collections.abc import Callable
from typing import Protocol

import redis
from redis.exceptions import RedisError, WatchError

from .contracts import ContextError


def decode(raw: object, default):
    if raw is None:
        return default
    if not isinstance(raw, (bytes, str)):
        raise ContextError("context_store_corrupt", 503)
    try:
        return json.loads(raw)
    except ValueError as exc:
        raise ContextError("context_store_corrupt", 503) from exc


class ContextStore(Protocol):
    def load(self, session_id: str) -> dict | None: ...
    def history(self, session_id: str) -> list[dict]: ...
    def commit(self, session_id: str, expected_revision: int, state: dict, record: dict, ttl_seconds: int) -> bool: ...


class MemoryContextStore:
    def __init__(
        self, *, max_history: int = 128, retention_seconds: int = 86400, clock: Callable[[], float] = time.time
    ) -> None:
        self._states: dict[str, dict] = {}
        self._histories: dict[str, list[dict]] = {}
        self._lock = threading.RLock()
        self.max_history = max_history
        self.retention_seconds = retention_seconds
        self.clock = clock
        self._expires: dict[str, float] = {}
        self._history_expires: dict[str, float] = {}

    def load(self, session_id: str) -> dict | None:
        with self._lock:
            if self.clock() >= self._expires.get(session_id, float("inf")):
                self._states.pop(session_id, None)
            return copy.deepcopy(self._states.get(session_id))

    def history(self, session_id: str) -> list[dict]:
        with self._lock:
            if self.clock() >= self._history_expires.get(session_id, float("inf")):
                self._histories.pop(session_id, None)
            return copy.deepcopy(self._histories.get(session_id, []))

    def commit(self, session_id: str, expected_revision: int, state: dict, record: dict, ttl_seconds: int) -> bool:
        with self._lock:
            current = self.load(session_id)
            if (current["revision"] if current else 0) != expected_revision:
                return False
            self._states[session_id] = copy.deepcopy(state)
            self._expires[session_id] = self.clock() + ttl_seconds
            self._history_expires[session_id] = self.clock() + self.retention_seconds
            self._histories[session_id] = [*self._histories.get(session_id, []), copy.deepcopy(record)][
                -self.max_history :
            ]
            return True


class RedisContextStore:
    def __init__(
        self,
        client: redis.Redis,
        *,
        namespace: str = "museum-context",
        retention_seconds: int = 86400,
        max_history: int = 128,
    ) -> None:
        if not namespace or "{" in namespace or "}" in namespace or retention_seconds < 1 or max_history < 1:
            raise ValueError("Invalid store configuration")
        self.client = client
        self.namespace = namespace
        self.retention_seconds = retention_seconds
        self.max_history = max_history

    def keys(self, session_id: str) -> tuple[str, str]:
        base = f"{self.namespace}:{{{session_id}}}"
        return base + ":state", base + ":history"

    def load(self, session_id: str) -> dict | None:
        try:
            value = self.client.get(self.keys(session_id)[0])
            state = decode(value, None)
            if state is not None and not isinstance(state, dict):
                raise ContextError("context_store_corrupt", 503)
            return state
        except RedisError as exc:
            raise ContextError("context_store_unavailable", 503) from exc

    def history(self, session_id: str) -> list[dict]:
        try:
            value = self.client.get(self.keys(session_id)[1])
            history = decode(value, [])
            if not isinstance(history, list) or any(not isinstance(record, dict) for record in history):
                raise ContextError("context_store_corrupt", 503)
            return history
        except RedisError as exc:
            raise ContextError("context_store_unavailable", 503) from exc

    def commit(self, session_id: str, expected_revision: int, state: dict, record: dict, ttl_seconds: int) -> bool:
        state_key, history_key = self.keys(session_id)
        try:
            with self.client.pipeline() as pipe:
                pipe.watch(state_key, history_key)
                raw = pipe.get(state_key)
                current = decode(raw, None)
                if (current["revision"] if current else 0) != expected_revision:
                    return False
                history_raw = pipe.get(history_key)
                history = decode(history_raw, [])
                pipe.multi()
                pipe.set(state_key, json.dumps(state), ex=ttl_seconds)
                pipe.set(history_key, json.dumps([*history, record][-self.max_history :]), ex=self.retention_seconds)
                pipe.execute()
                return True
        except WatchError:
            return False
        except RedisError as exc:
            raise ContextError("context_store_unavailable", 503) from exc
