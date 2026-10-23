"""Trusted operator setup through Context Gateway; never constructs canonical state locally."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from contextlib import suppress
from urllib.parse import urlparse

import httpx

from .clients import BusinessGateway, HTTPBusinessGateway
from .contracts import AgentError, validate


def prepare_session(
    gateway: BusinessGateway, terminal_id: str, *, session_id: str | None = None, exhibit_id: str | None = None
) -> dict:
    expected_session_id = session_id

    def checked(snapshot):
        validate("context/snapshot.schema.json", snapshot)
        if (
            snapshot["terminal_id"] != terminal_id
            or expected_session_id
            and snapshot["session_id"] != expected_session_id
        ):
            raise AgentError("pilot_session_owner_mismatch")
        return snapshot

    snapshot = checked(
        gateway.call("context.get", {"session_id": session_id})
        if session_id
        else gateway.call("session.open", {"terminal_id": terminal_id})
    )
    expected_session_id = snapshot["session_id"]
    if exhibit_id:
        snapshot = checked(
            gateway.call(
                "exhibit.select",
                {
                    "session_id": snapshot["session_id"],
                    "entity_id": exhibit_id,
                    "expected_revision": snapshot["revision"],
                },
            )
        )
        if snapshot["exhibit"]["entity_id"] != exhibit_id:
            raise AgentError("pilot_exhibit_mismatch")
    return {
        "schema": "museum-pilot-session/0.1",
        "scope": "resolver_session_only",
        "product_gate_eligible": False,
        "session_id": snapshot["session_id"],
        "terminal_id": snapshot["terminal_id"],
        "space": {key: snapshot["space"][key] for key in ("museum_id", "gallery_id", "space_id")},
        "exhibit_id": snapshot["exhibit"]["entity_id"],
        "revision": snapshot["revision"],
        "ready": snapshot["exhibit"]["entity_id"] is not None,
    }


def run(argv=None, *, env=None, output=None, gateway_factory=HTTPBusinessGateway) -> int:
    parser = argparse.ArgumentParser(description="通过可信 Context Resolver 建立导览会话；不导入演示内容。")
    parser.add_argument("--terminal-id", required=True)
    parser.add_argument("--exhibit-id")
    parser.add_argument("--session-id", help="复用已有会话；缺省时创建新会话")
    args = parser.parse_args(argv)
    env = os.environ if env is None else env
    output = sys.stdout if output is None else output
    gateway = None
    try:
        for value in (args.terminal_id, args.exhibit_id, args.session_id):
            if value is not None and not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
                raise ValueError("invalid_id")
        base_url = env["CONTEXT_BASE_URL"]
        url = urlparse(base_url)
        if (
            (url.scheme != "https" and not (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")))
            or url.path not in ("", "/")
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
        ):
            raise ValueError("invalid_origin")
        if url.port == 0:
            raise ValueError("invalid_port")
        keys = json.loads(env["CONTEXT_TERMINAL_KEYS"])
        key = keys[args.terminal_id]
        if not isinstance(key, str) or not key:
            raise ValueError("invalid_key")
        gateway = gateway_factory(base_url, key)
        report = prepare_session(gateway, args.terminal_id, session_id=args.session_id, exhibit_id=args.exhibit_id)
        output.write(json.dumps(report, ensure_ascii=False) + "\n")
        return 0 if report["ready"] else 1
    except (AgentError, ValueError, KeyError, TypeError, OSError, httpx.HTTPError, httpx.InvalidURL):
        output.write(
            json.dumps(
                {
                    "schema": "museum-pilot-session/0.1",
                    "ready": False,
                    "error": "pilot_session_failed",
                    "hint": "检查 Context 地址、终端凭据、会话和展品归属；不自动重试或回退。",
                },
                ensure_ascii=False,
            )
            + "\n"
        )
        return 1
    finally:
        if gateway is not None:
            # Do not expose transport cleanup errors in an otherwise sanitized operator result.
            with suppress(httpx.HTTPError, OSError):
                gateway.close()


if __name__ == "__main__":
    raise SystemExit(run())
