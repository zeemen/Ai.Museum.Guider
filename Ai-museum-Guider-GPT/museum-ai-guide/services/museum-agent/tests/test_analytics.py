from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor

import pytest
from museum_agent.analytics import EventJournal, LatencyProfiler, ProactiveCooldown, analyze, dashboard, replay
from museum_agent.contracts import AgentError


def event(kind, at=0, session="s1", turn="t1", data=None, id=None):
    return {
        "schema": "museum-ux-event/0.1",
        "event_id": id or f"{session}_{turn}_{kind}_{at}",
        "session_id": session,
        "turn_id": turn,
        "at_ms": at,
        "kind": kind,
        "data": data or {},
    }


def closed(session, count):
    result = []
    for n in range(count):
        result += [
            event("turn_started", n * 10, session, f"t{n}"),
            event("turn_finished", n * 10 + 1, session, f"t{n}", {"outcome": "success"}),
        ]
    return result + [event("session_closed", count * 10, session)]


def test_cohort_metrics_exclude_open_sessions():
    events = closed("a", 1) + closed("b", 3) + [event("turn_started", session="open")]
    report = analyze(events)
    assert report["conversation"] == {
        "closed_sessions": 2,
        "open_sessions": 1,
        "second_turn_sessions": 1,
        "second_turn_rate": 0.5,
        "depth_histogram": {1: 1, 3: 1},
        "mean_depth": 2,
    }
    assert report["false_cut"]["rate"] is None
    assert report["human_ux_score"] is None


def test_reviews_and_nearest_rank_latency():
    events = [event("turn_started")]
    for i, stage in enumerate(["context", "agent_response"]):
        events.append(event("latency", i + 1, data={"stage": stage, "duration_ms": 2500}))
    events += [
        event("correction", 3, data={"category": "topic", "source": "explicit_user_signal"}),
        event("cut_review", 4, data={"false_cut": False, "source": "human_review"}),
    ]
    report = analyze(events)
    assert report["corrections"]["observed_rate"] == 1
    assert report["false_cut"]["rate"] == 0
    assert len(report["slow_observations"]) == 2
    assert report["latency"]["context"] == {"count": 1, "p50_ms": 2500, "p95_ms": 2500}


@pytest.mark.parametrize(
    "change",
    [
        {"user_text": "private"},
        {"at_ms": -1},
        {"at_ms": True},
        {"session_id": "<script>"},
        {"kind": "unknown"},
        {"data": {"raw_audio": "abc"}},
    ],
)
def test_strict_event_contract(change):
    with pytest.raises(AgentError):
        EventJournal().append({**event("turn_started"), **change})


@pytest.mark.parametrize("value", [math.nan, math.inf, -1, True])
def test_invalid_latency(value):
    with pytest.raises((ValueError, AgentError)):
        EventJournal().append(event("latency", data={"stage": "context", "duration_ms": value}))


def test_journal_dedup_conflict_capacity_and_copy():
    journal = EventJournal(1)
    original = event("turn_started")
    journal.append(original)
    journal.append(original)
    original["at_ms"] = 9
    assert journal.snapshot()[0]["at_ms"] == 0
    with pytest.raises(ValueError, match="conflict"):
        journal.append(original)
    with pytest.raises(ValueError, match="capacity"):
        journal.append(event("turn_started", turn="t2"))


def test_concurrent_dedup():
    journal = EventJournal()
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda _: journal.append(event("turn_started")), range(40)))
    assert len(journal.snapshot()) == 1


def test_latency_profiler_records_exception_with_monotonic_clock():
    readings = iter([1.0, 2.0, 2.125])
    journal = EventJournal()
    with (
        pytest.raises(RuntimeError),
        LatencyProfiler(journal, lambda: next(readings)).measure("s1", "t1", "agent_response"),
    ):
        raise RuntimeError("provider failed")
    assert journal.snapshot()[0]["data"]["duration_ms"] == 125


@pytest.mark.parametrize(
    "events",
    [
        [event("turn_finished", data={"outcome": "success"})],
        [event("turn_started"), event("turn_started", 1)],
        [event("turn_started"), event("session_closed", 1)],
        [event("turn_started"), event("gesture_played", 1, data={"gesture": "explain"})],
        [event("turn_started"), event("playback", 1, data={"action": "finish"})],
        closed("s1", 1) + [event("turn_started", 20, turn="later")],
    ],
)
def test_replay_rejects_impossible_transitions(events):
    with pytest.raises(ValueError):
        replay(events)


def test_replay_order_dedup_no_execution():
    events = [
        event("turn_started"),
        event("playback", 1, data={"action": "start"}),
        event("gesture_played", 2, data={"gesture": "explain"}),
        event("playback", 60001, data={"action": "stop"}),
    ]
    report = analyze(list(reversed(events)) + [events[0]])
    assert report["event_count"] == 4
    assert report["gestures"]["per_playback_minute"] == 1
    assert report["gestures"]["tuning"] == "retain_policy"
    assert report["timeline"][-1]["playing"] is False
    incomplete = analyze(events[:-1])
    assert incomplete["gestures"]["per_playback_minute"] is None


def test_duplicate_observations_do_not_inflate_metrics():
    start = event("turn_started")
    for kind, data in [
        ("cut_review", {"false_cut": True, "source": "human_review"}),
        ("correction", {"category": "entity", "source": "human_review"}),
        ("latency", {"stage": "context", "duration_ms": 1}),
    ]:
        with pytest.raises(ValueError, match="multiple"):
            analyze([start, event(kind, 1, data=data), event(kind, 2, data=data)])


def test_proactive_opt_in_wait_cancel_and_clock():
    assert not ProactiveCooldown().reserve(0, session_active=True, idle=True, consent=True)
    guard = ProactiveCooldown(10000, enabled=True)
    assert not guard.reserve(0, session_active=True, idle=True, consent=True)
    assert not guard.reserve(9999, session_active=True, idle=True, consent=True)
    assert not guard.reserve(10000, session_active=True, idle=False, consent=True)
    assert guard.reserve(10000, session_active=True, idle=True, consent=True)
    assert not guard.reserve(20000, session_active=True, idle=True, consent=True)
    assert guard.user_activity(20000)
    assert not guard.reserve(29999, session_active=True, idle=True, consent=True)
    assert guard.reserve(30000, session_active=True, idle=True, consent=True)
    guard.finish(30001)
    with pytest.raises(ValueError):
        guard.user_activity(1)


def test_dashboard_escapes_imported_content():
    page = dashboard({"payload": "</pre><script>alert(1)</script>"})
    assert "<script>" not in page
    assert "&lt;script&gt;" in page
    assert "default-src 'none'" in page
