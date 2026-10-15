from __future__ import annotations

import copy
import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import fakeredis
import httpx
import pytest
import redis
from fastapi.testclient import TestClient
from museum_context.api import create_app
from museum_context.catalog import HTTPKnowledgeCatalog
from museum_context.contracts import ROOT, ContextError, validate
from museum_context.gateway import ContextGateway
from museum_context.resolver import ContextResolver
from museum_context.store import MemoryContextStore, RedisContextStore
from museum_tool_gateway.gateway import Principal, ToolError

OWNER = Principal("terminal:t1", frozenset({"context.read", "context.write", "terminal:t1"}))
OTHER = Principal("terminal:t2", frozenset({"context.read", "context.write", "terminal:t2"}))


class Clock:
    def __init__(self):
        self.now = datetime(2026, 10, 14, 12, tzinfo=UTC)

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += timedelta(seconds=seconds)


class Catalog:
    def __init__(self):
        self.items = {
            "e1": {"entity_id": "e1", "museum_id": "m1", "gallery_id": "g1"},
            "e2": {"entity_id": "e2", "museum_id": "m1", "gallery_id": "g1"},
            "other-gallery": {"entity_id": "other-gallery", "museum_id": "m1", "gallery_id": "g2"},
        }
        self.names = {"展品一": ["e1"], "展品二": ["e2"], "同名器物": ["e1", "e2"], "别厅": ["other-gallery"]}

    def exhibit(self, entity_id):
        if entity_id not in self.items:
            raise ContextError("exhibit_not_found", 404)
        return copy.deepcopy(self.items[entity_id])

    def aliases(self, label, museum_id):
        return self.names.get(label, [])


def registry():
    return {
        "schema": "museum-terminal-registry/1.0",
        "bindings": [
            {
                "terminal_id": "t1",
                "museum_id": "m1",
                "gallery_id": "g1",
                "space_id": "s1",
                "version": 1,
                "default_entity_id": None,
            },
            {
                "terminal_id": "t2",
                "museum_id": "m1",
                "gallery_id": "g2",
                "space_id": "s2",
                "version": 1,
                "default_entity_id": None,
            },
        ],
    }


@pytest.fixture
def context():
    clock = Clock()
    policy = json.loads((ROOT / "config/context-policy.json").read_text())
    store = MemoryContextStore(clock=lambda: clock().timestamp())
    resolver = ContextResolver(store, Catalog(), registry(), policy=policy, clock=clock)
    return ContextGateway(resolver), clock, store


def opened(gateway):
    return gateway.execute("session.open", {"terminal_id": "t1"}, OWNER)


def select(gateway, snapshot, entity="e1"):
    return gateway.execute(
        "exhibit.select",
        {"session_id": snapshot["session_id"], "entity_id": entity, "expected_revision": snapshot["revision"]},
        OWNER,
    )


def test_immutable_snapshot_space_and_mutation_rejection(context):
    gateway, _, _ = context
    initial = opened(gateway)
    validate("snapshot", initial)
    chosen = select(gateway, initial)
    assert chosen["space"] == initial["space"]
    assert chosen["space"]["confidence"] == 1
    assert chosen["snapshot_id"] != initial["snapshot_id"]
    chosen["space"]["museum_id"] = "forged"
    live = gateway.execute("context.get", {"session_id": initial["session_id"]}, OWNER)
    assert live["space"]["museum_id"] == "m1"
    old = gateway.execute(
        "snapshot.get", {"session_id": initial["session_id"], "snapshot_id": initial["snapshot_id"]}, OWNER
    )
    assert old["exhibit"]["entity_id"] is None
    with pytest.raises(ToolError, match="invalid_arguments"):
        gateway.execute(
            "exhibit.select",
            {"session_id": initial["session_id"], "entity_id": "e1", "expected_revision": 2, "space_id": "wrong"},
            OWNER,
        )


def test_terminal_and_session_isolation(context):
    gateway, _, _ = context
    with pytest.raises(ContextError, match="terminal_not_allowed"):
        gateway.execute("session.open", {"terminal_id": "t2"}, OWNER)
    first = opened(gateway)
    second = opened(gateway)
    select(gateway, first)
    assert gateway.execute("context.get", {"session_id": second["session_id"]}, OWNER)["exhibit"]["entity_id"] is None
    for operation, payload in (
        ("context.get", {"session_id": first["session_id"]}),
        ("snapshot.get", {"session_id": first["session_id"], "snapshot_id": first["snapshot_id"]}),
        ("context.replay", {"session_id": first["session_id"]}),
    ):
        with pytest.raises(ContextError, match="session_not_owned"):
            gateway.execute(operation, payload, OTHER)


def test_outside_gallery_unknown_exhibit_and_revision_conflict(context):
    gateway, _, _ = context
    initial = opened(gateway)
    with pytest.raises(ContextError, match="outside_terminal_gallery"):
        select(gateway, initial, "other-gallery")
    with pytest.raises(ContextError, match="exhibit_not_found"):
        select(gateway, initial, "missing")
    select(gateway, initial)
    with pytest.raises(ContextError, match="revision_conflict"):
        select(gateway, initial, "e2")


def test_alias_selection_ambiguity_and_no_context_mutation(context):
    gateway, _, _ = context
    initial = opened(gateway)
    result = gateway.execute(
        "exhibit.select_alias",
        {"session_id": initial["session_id"], "label": "同名器物", "expected_revision": 1},
        OWNER,
    )
    assert result["status"] == "ambiguous" and result["snapshot"] is None
    assert gateway.execute("context.get", {"session_id": initial["session_id"]}, OWNER)["revision"] == 1
    resolved = gateway.execute(
        "exhibit.select_alias", {"session_id": initial["session_id"], "label": "展品一", "expected_revision": 1}, OWNER
    )
    assert resolved["snapshot"]["exhibit"]["entity_id"] == "e1"
    assert resolved["snapshot"]["exhibit"]["confidence"] == 0.9
    unknown = gateway.execute("reference.resolve", {"session_id": initial["session_id"], "text": "别厅"}, OWNER)
    assert unknown["status"] == "unknown"


@pytest.mark.parametrize(
    "question", ["这是什么？", "它为什么这么长？", "那后来呢？", "这个是做什么的？", "这件是什么材料？", "为什么？"]
)
def test_followup_current_reference(context, question):
    gateway, _, _ = context
    initial = select(gateway, opened(gateway))
    result = gateway.execute("reference.resolve", {"session_id": initial["session_id"], "text": question}, OWNER)
    assert result["status"] == "resolved"
    assert result["entity_ids"] == ["e1"]
    assert (
        gateway.execute("context.get", {"session_id": initial["session_id"]}, OWNER)["snapshot_id"]
        == initial["snapshot_id"]
    )


def test_previous_reference_and_comparison(context):
    gateway, _, _ = context
    initial = select(gateway, opened(gateway))
    second = select(gateway, initial, "e2")
    previous = gateway.execute(
        "reference.resolve", {"session_id": initial["session_id"], "text": "刚才那个是什么？"}, OWNER
    )
    assert previous["entity_ids"] == ["e1"]
    pair = gateway.execute(
        "reference.resolve", {"session_id": initial["session_id"], "text": "它和刚才那个有什么区别？"}, OWNER
    )
    assert pair["entity_ids"] == ["e2", "e1"]
    assert pair["snapshot_id"] == second["snapshot_id"]


def test_expiry_does_not_resurrect_reference_or_renew_session(context):
    gateway, clock, _ = context
    selected = select(gateway, opened(gateway))
    clock.advance(301)
    expired = gateway.execute("context.get", {"session_id": selected["session_id"]}, OWNER)
    assert expired["exhibit"]["entity_id"] is None
    assert expired["exhibit"]["confidence"] == 0
    assert expired["valid_until"] == selected["valid_until"]
    assert expired["revision"] == selected["revision"] + 1
    result = gateway.execute("reference.resolve", {"session_id": selected["session_id"], "text": "它是谁？"}, OWNER)
    assert result["status"] == "unknown"
    assert (
        gateway.execute(
            "snapshot.get", {"session_id": selected["session_id"], "snapshot_id": selected["snapshot_id"]}, OWNER
        )["exhibit"]["entity_id"]
        == "e1"
    )
    clock.advance(1500)
    with pytest.raises(ContextError, match="expired"):
        gateway.execute("context.get", {"session_id": selected["session_id"]}, OWNER)


def test_previous_expiry_is_not_extended_by_new_selection(context):
    gateway, clock, _ = context
    initial = select(gateway, opened(gateway))
    clock.advance(200)
    second = select(gateway, initial, "e2")
    clock.advance(101)
    live = gateway.execute("context.get", {"session_id": second["session_id"]}, OWNER)
    assert live["exhibit"]["entity_id"] == "e2"
    assert live["exhibit"]["previous_entity_id"] is None
    assert (
        gateway.execute("reference.resolve", {"session_id": live["session_id"], "text": "刚才那个"}, OWNER)["status"]
        == "unknown"
    )


def test_conversation_last_eight_and_input_snapshot_binding(context):
    gateway, _, _ = context
    original = select(gateway, opened(gateway))
    live = select(gateway, original, "e2")
    for index in range(10):
        live = gateway.execute(
            "conversation.append",
            {
                "session_id": live["session_id"],
                "turn_id": f"turn-{index}",
                "context_snapshot_id": original["snapshot_id"],
                "user_text": "它是什么？",
                "assistant_text": "测试回答",
                "expected_revision": live["revision"],
            },
            OWNER,
        )
    assert len(live["conversation"]["turns"]) == 8
    assert live["conversation"]["turns"][0]["turn_id"] == "turn-2"
    assert all(turn["entity_id"] == "e1" for turn in live["conversation"]["turns"])
    assert live["exhibit"]["entity_id"] == "e2"
    result = gateway.execute("context.replay", {"session_id": live["session_id"]}, OWNER)
    assert result["verified"] and result["count"] == 13


def test_turn_retry_idempotence_and_conflicting_payload(context):
    gateway, _, _ = context
    live = opened(gateway)
    arguments = {
        "session_id": live["session_id"],
        "turn_id": "turn",
        "context_snapshot_id": live["snapshot_id"],
        "user_text": "你好",
        "assistant_text": "你好",
        "expected_revision": live["revision"],
    }
    once = gateway.execute("conversation.append", arguments, OWNER)
    again = gateway.execute("conversation.append", arguments, OWNER)
    assert once["snapshot_id"] == again["snapshot_id"]
    with pytest.raises(ContextError, match="turn_id_conflict"):
        gateway.execute("conversation.append", {**arguments, "user_text": "不同的文本"}, OWNER)


def test_cas_concurrent_writers_do_not_overwrite(context):
    gateway, _, _ = context
    initial = opened(gateway)

    def attempt(entity):
        try:
            return select(gateway, initial, entity)
        except ContextError as error:
            return error

    with ThreadPoolExecutor(max_workers=2) as pool:
        result = list(pool.map(attempt, ["e1", "e2"]))
    assert sum(isinstance(item, ContextError) for item in result) == 1
    assert gateway.execute("context.get", {"session_id": initial["session_id"]}, OWNER)["revision"] == 2


def test_replay_detects_tampering_and_survives_pruning(context):
    gateway, _, store = context
    store.max_history = 2
    initial = opened(gateway)
    first = select(gateway, initial)
    second = select(gateway, first, "e2")
    report = gateway.execute("context.replay", {"session_id": initial["session_id"]}, OWNER)
    assert report["anchored_revision"] == 1
    assert report["count"] == 2
    with pytest.raises(ContextError, match="pruned"):
        gateway.execute(
            "snapshot.get", {"session_id": initial["session_id"], "snapshot_id": initial["snapshot_id"]}, OWNER
        )
    store._histories[initial["session_id"]][-1]["event"]["entity_id"] = "e1"
    with pytest.raises(ContextError, match="replay_mismatch"):
        gateway.execute("context.replay", {"session_id": second["session_id"]}, OWNER)


def test_policy_confidence_and_registry_pinning(context):
    gateway, _, _ = context
    gateway.resolver.policy["alias_confidence"] = 0.5
    initial = opened(gateway)
    chosen = gateway.execute(
        "exhibit.select_alias", {"session_id": initial["session_id"], "label": "展品一", "expected_revision": 1}, OWNER
    )["snapshot"]
    assert (
        gateway.execute("reference.resolve", {"session_id": chosen["session_id"], "text": "它"}, OWNER)["status"]
        == "unknown"
    )
    selected = select(gateway, chosen, "e2")
    assert (
        gateway.execute("reference.resolve", {"session_id": chosen["session_id"], "text": "刚才那个"}, OWNER)["status"]
        == "unknown"
    )
    gateway.resolver.bindings["t1"]["space_id"] = "new-space"
    assert gateway.execute("context.get", {"session_id": selected["session_id"]}, OWNER)["space"]["space_id"] == "s1"
    assert opened(gateway)["space"]["space_id"] == "new-space"


def test_api_auth_and_terminal_scopes(context):
    gateway, _, _ = context
    with TestClient(create_app(gateway, {"t1": "test-one", "t2": "test-two"}, "test-audit")) as client:
        assert client.post("/v1/tools/session.open", json={"terminal_id": "t1"}).status_code == 401
        first = {"Authorization": "Bearer test-one"}
        second = {"Authorization": "Bearer test-two"}
        audit = {"Authorization": "Bearer test-audit"}
        initial = client.post("/v1/tools/session.open", json={"terminal_id": "t1"}, headers=first).json()["data"]
        assert (
            client.post("/v1/tools/context.get", json={"session_id": initial["session_id"]}, headers=second).status_code
            == 403
        )
        assert client.post("/v1/tools/session.open", json={"terminal_id": "t2"}, headers=first).status_code == 403
        assert (
            client.post("/v1/tools/context.get", json={"session_id": initial["session_id"]}, headers=audit).status_code
            == 200
        )
        assert (
            client.post(
                "/v1/tools/exhibit.select",
                json={"session_id": initial["session_id"], "entity_id": "e1", "expected_revision": 1},
                headers=audit,
            ).status_code
            == 403
        )


def test_knowledge_gateway_http_contract_and_fail_closed():
    def respond(request):
        assert request.headers["Authorization"] == "Bearer test-read"
        if request.url.path.endswith("exhibit.get"):
            assert json.loads(request.content) == {"identifier": "e1"}
            return httpx.Response(200, json={"data": {"entity_id": "e1", "museum_id": "m1", "gallery_id": "g1"}})
        return httpx.Response(200, json={"data": {"status": "resolved", "entity_ids": ["e1"]}})

    catalog = HTTPKnowledgeCatalog("http://knowledge.test", "test-read", transport=httpx.MockTransport(respond))
    assert catalog.exhibit("e1")["gallery_id"] == "g1"
    assert catalog.aliases("展品一", "m1") == ["e1"]
    catalog.close()
    failed = HTTPKnowledgeCatalog(
        "http://knowledge.test", "test-read", transport=httpx.MockTransport(lambda _: httpx.Response(503))
    )
    with pytest.raises(ContextError, match="gateway_unavailable"):
        failed.exhibit("e1")
    failed.close()


@pytest.mark.parametrize("backend", ["fake", "real"])
def test_redis_atomic_snapshots_ttl_and_cross_resolver_visibility(backend):
    if backend == "real" and not os.getenv("CONTEXT_TEST_REDIS_URL"):
        pytest.skip("Isolated Redis not configured")
    client = (
        fakeredis.FakeRedis(decode_responses=True)
        if backend == "fake"
        else redis.Redis.from_url(os.environ["CONTEXT_TEST_REDIS_URL"], decode_responses=True)
    )
    prefix = f"ac041-test-{uuid4().hex}"
    store = RedisContextStore(client, namespace=prefix)
    gateway = ContextGateway(ContextResolver(store, Catalog(), registry()))
    initial = opened(gateway)
    chosen = select(gateway, initial)
    second = ContextGateway(ContextResolver(RedisContextStore(client, namespace=prefix), Catalog(), registry()))
    assert (
        second.execute("context.get", {"session_id": chosen["session_id"]}, OWNER)["snapshot_id"]
        == chosen["snapshot_id"]
    )
    assert second.execute("context.replay", {"session_id": chosen["session_id"]}, OWNER)["verified"]
    state_key, history_key = store.keys(initial["session_id"])
    assert 0 < client.ttl(state_key) <= 1800
    assert client.ttl(history_key) > client.ttl(state_key)
    client.delete(state_key)
    with pytest.raises(ContextError, match="expired"):
        second.execute("context.get", {"session_id": initial["session_id"]}, OWNER)
    assert (
        second.execute(
            "snapshot.get", {"session_id": initial["session_id"], "snapshot_id": chosen["snapshot_id"]}, OWNER
        )["exhibit"]["entity_id"]
        == "e1"
    )
    client.delete(history_key)
    client.close()


def test_history_retention_after_session_expiry(context):
    gateway, clock, _ = context
    initial = opened(gateway)
    clock.advance(1801)
    assert gateway.execute("context.replay", {"session_id": initial["session_id"]}, OWNER)["verified"]
    clock.advance(86400)
    with pytest.raises(ContextError, match="expired"):
        gateway.execute("context.replay", {"session_id": initial["session_id"]}, OWNER)


def test_catalog_failure_cannot_change_canonical_exhibit(context):
    gateway, _, _ = context
    live = select(gateway, opened(gateway))

    class FailedCatalog:
        def exhibit(self, entity_id):
            raise ContextError("knowledge_gateway_unavailable", 503)

        def aliases(self, label, museum_id):
            raise ContextError("knowledge_gateway_unavailable", 503)

    gateway.resolver.catalog = FailedCatalog()
    with pytest.raises(ContextError, match="gateway_unavailable"):
        select(gateway, live, "e2")
    assert (
        gateway.execute("context.get", {"session_id": live["session_id"]}, OWNER)["snapshot_id"] == live["snapshot_id"]
    )


def test_snapshot_id_from_another_session_cannot_bind_turn(context):
    gateway, _, _ = context
    first, second = opened(gateway), opened(gateway)
    with pytest.raises(ContextError, match="snapshot_not_found"):
        gateway.execute(
            "conversation.append",
            {
                "session_id": first["session_id"],
                "turn_id": "t",
                "context_snapshot_id": second["snapshot_id"],
                "user_text": "这个是什么？",
                "assistant_text": "",
                "expected_revision": 1,
            },
            OWNER,
        )


def test_expired_current_cannot_become_previous_after_selection(context):
    gateway, clock, _ = context
    initial = select(gateway, opened(gateway))
    clock.advance(301)
    selected = select(gateway, initial, "e2")
    assert selected["exhibit"]["previous_entity_id"] is None
    assert (
        gateway.execute("reference.resolve", {"session_id": selected["session_id"], "text": "刚才那个"}, OWNER)[
            "status"
        ]
        == "unknown"
    )


@pytest.mark.parametrize("backend", ["fake", "real"])
def test_redis_concurrent_writer_cas_and_failed_write_no_partial_history(backend):
    if backend == "real" and not os.getenv("CONTEXT_TEST_REDIS_URL"):
        pytest.skip("Isolated Redis not configured")
    client = (
        fakeredis.FakeRedis(decode_responses=True)
        if backend == "fake"
        else redis.Redis.from_url(os.environ["CONTEXT_TEST_REDIS_URL"], decode_responses=True)
    )
    prefix = f"ac041-cas-{uuid4().hex}"
    store = RedisContextStore(client, namespace=prefix)
    first = ContextGateway(ContextResolver(store, Catalog(), registry()))
    second = ContextGateway(ContextResolver(RedisContextStore(client, namespace=prefix), Catalog(), registry()))
    initial = opened(first)

    def write(pair):
        gateway, entity = pair
        try:
            return select(gateway, initial, entity)
        except ContextError as error:
            return error

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, [(first, "e1"), (second, "e2")]))
    assert sum(isinstance(item, ContextError) for item in results) == 1
    assert first.execute("context.replay", {"session_id": initial["session_id"]}, OWNER)["count"] == 2
    client.delete(*store.keys(initial["session_id"]))
    client.close()


@pytest.mark.skipif(not os.getenv("CONTEXT_TEST_REDIS_URL"), reason="Isolated Redis not configured")
def test_real_redis_expires_session_key_without_expiring_snapshots():
    import time

    client = redis.Redis.from_url(os.environ["CONTEXT_TEST_REDIS_URL"], decode_responses=True)
    prefix = f"ac041-ttl-{uuid4().hex}"
    policy = json.loads((ROOT / "config/context-policy.json").read_text())
    policy.update(session_ttl_seconds=1, exhibit_ttl_seconds=1)
    store = RedisContextStore(client, namespace=prefix)
    gateway = ContextGateway(ContextResolver(store, Catalog(), registry(), policy=policy))
    initial = opened(gateway)
    time.sleep(1.05)
    assert client.exists(store.keys(initial["session_id"])[0]) == 0
    with pytest.raises(ContextError, match="expired"):
        gateway.execute("context.get", {"session_id": initial["session_id"]}, OWNER)
    assert (
        gateway.execute(
            "snapshot.get", {"session_id": initial["session_id"], "snapshot_id": initial["snapshot_id"]}, OWNER
        )["revision"]
        == 1
    )
    client.delete(*store.keys(initial["session_id"]))
    client.close()


def test_corrupt_redis_json_fails_closed():
    client = fakeredis.FakeRedis(decode_responses=True)
    store = RedisContextStore(client, namespace="corrupt-test")
    state_key, history_key = store.keys("test-session")
    client.set(state_key, "not json")
    with pytest.raises(ContextError, match="store_corrupt"):
        store.load("test-session")
    client.set(history_key, "[]oops")
    with pytest.raises(ContextError, match="store_corrupt"):
        store.history("test-session")
    client.close()
