"""Bounded, explicit UX evaluation; no speech, visitor identity, or context mutation."""

from __future__ import annotations

import copy
import html
import json
import math
import threading
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from uuid import uuid4

from .contracts import AgentError, validate


class EventJournal:
    """One evaluation cohort, one relative monotonic clock domain; never silently evicts."""

    def __init__(self, capacity: int = 10000):
        if type(capacity) is not int or capacity < 1:
            raise ValueError("invalid capacity")
        self.capacity = capacity
        self._events: dict[str, dict] = {}
        self._lock = threading.Lock()

    def append(self, event: dict) -> None:
        self.append_many([event])

    def append_many(self, events: list[dict]) -> None:
        pending: dict[str, dict] = {}
        for event in events:
            validate("analytics/event.schema.json", event)
            json.dumps(event, allow_nan=False)
            if event["event_id"] in pending and pending[event["event_id"]] != event:
                raise ValueError("event_id conflict")
            pending[event["event_id"]] = copy.deepcopy(event)
        with self._lock:
            for event_id, event in pending.items():
                if event_id in self._events and self._events[event_id] != event:
                    raise ValueError("event_id conflict")
            if len(self._events.keys() | pending.keys()) > self.capacity:
                raise ValueError("evaluation capacity reached; export and start a new cohort")
            self._events.update(pending)

    def snapshot(self) -> list[dict]:
        with self._lock:
            return copy.deepcopy(list(self._events.values()))


class ResponseRecorder:
    """Explicit API opt-in. Measures successful response preparation, never audible latency."""

    def __init__(self, journal: EventJournal, clock: Callable[[], float] = time.monotonic):
        self.journal, self.clock = journal, clock
        self.origin = clock()
        self.dropped_turns = 0
        self._lock = threading.Lock()

    def record(self, session_id: str, turn_id: str, started: float) -> None:
        ended = self.clock()
        begin_ms, end_ms = round((started - self.origin) * 1000), round((ended - self.origin) * 1000)
        # Retried response IDs are one logical turn, not extra conversation depth.
        from hashlib import sha256

        prefix = sha256((session_id + ":" + turn_id).encode()).hexdigest()
        events = []
        for index, (kind, at, data) in enumerate(
            [
                ("turn_started", begin_ms, {}),
                ("latency", end_ms, {"stage": "agent_response", "duration_ms": (ended - started) * 1000}),
                ("turn_finished", end_ms, {"outcome": "success"}),
            ]
        ):
            events.append(
                {
                    "schema": "museum-ux-event/0.1",
                    "event_id": prefix + str(index),
                    "session_id": session_id,
                    "turn_id": turn_id,
                    "at_ms": at,
                    "kind": kind,
                    "data": data,
                }
            )
        with self._lock:
            existing = {event["event_id"] for event in self.journal.snapshot()}
            if events[0]["event_id"] in existing:
                return
            try:
                self.journal.append_many(events)
            except (AgentError, ValueError):
                self.dropped_turns += 1


class LatencyProfiler:
    def __init__(self, journal: EventJournal, clock: Callable[[], float] = time.monotonic):
        self.journal, self.clock = journal, clock
        self.origin = clock()

    @contextmanager
    def measure(self, session_id: str, turn_id: str, stage: str) -> Iterator[None]:
        started = self.clock()
        try:
            yield
        finally:
            ended = self.clock()
            self.journal.append(
                {
                    "schema": "museum-ux-event/0.1",
                    "event_id": uuid4().hex,
                    "session_id": session_id,
                    "turn_id": turn_id,
                    "at_ms": round((ended - self.origin) * 1000),
                    "kind": "latency",
                    "data": {"stage": stage, "duration_ms": (ended - started) * 1000},
                }
            )


def _percentiles(values: list[float]) -> dict:
    ordered = sorted(values)
    return {
        "count": len(values),
        **{f"p{p}_ms": ordered[math.ceil(len(values) * p / 100) - 1] if values else None for p in (50, 95)},
    }


def replay(events: list[dict]) -> list[dict]:
    """Review only: never invokes tools, playback, TTS, or the Context Resolver."""
    journal = EventJournal(max(1, len(events)))
    for event in events:
        journal.append(event)
    ordered = sorted(journal.snapshot(), key=lambda e: e["at_ms"])
    sessions: set[str] = set()
    turns: dict[tuple[str, str], str] = {}
    playing: set[tuple[str, str]] = set()
    result = []
    for event in ordered:
        session, turn, kind = event["session_id"], event["turn_id"], event["kind"]
        key = (session, turn)
        if session in sessions:
            raise ValueError("event after closed session")
        if kind == "turn_started":
            if key in turns:
                raise ValueError("duplicate turn start")
            turns[key] = "active"
        elif kind == "session_closed":
            if any(s == session and state == "active" for (s, _), state in turns.items()):
                raise ValueError("session closed with unfinished turns")
            if any(s == session for s, _ in playing):
                raise ValueError("session closed during playback")
            sessions.add(session)
        else:
            if key not in turns:
                raise ValueError("event without turn start")
            if kind == "turn_finished":
                if turns[key] != "active":
                    raise ValueError("duplicate turn finish")
                turns[key] = event["data"]["outcome"]
            elif kind == "playback":
                action = event["data"]["action"]
                if action == "start":
                    if key in playing or any(s == session for s, _ in playing):
                        raise ValueError("overlapping playback")
                    playing.add(key)
                elif key not in playing:
                    raise ValueError("playback end without start")
                else:
                    playing.remove(key)
            elif kind == "gesture_played" and key not in playing:
                raise ValueError("gesture without playback")
        result.append({**event, "turn_state": turns.get(key), "playing": key in playing})
    return result


def analyze(events: list[dict], slow_ms: float = 2000) -> dict:
    if not math.isfinite(slow_ms) or slow_ms <= 0:
        raise ValueError("invalid slow threshold")
    timeline = replay(events)
    stages: dict[str, list[float]] = defaultdict(list)
    seen_latency: set[tuple[str, str, str]] = set()
    starts: dict[str, set[str]] = defaultdict(set)
    closed: set[str] = set()
    corrections: dict[tuple[str, str], str] = {}
    cuts: dict[tuple[str, str], bool] = {}
    slow = []
    gestures = 0
    playback_start: dict[str, int] = {}
    playback_ms = 0
    for event in timeline:
        session, turn, kind, data = (event[k] for k in ("session_id", "turn_id", "kind", "data"))
        key = (session, turn)
        if kind == "turn_started":
            starts[session].add(turn)
        elif kind == "session_closed":
            closed.add(session)
        elif kind == "latency":
            metric_key = (session, turn, data["stage"])
            if metric_key in seen_latency:
                raise ValueError("multiple latency observations for one turn stage")
            seen_latency.add(metric_key)
            stages[data["stage"]].append(data["duration_ms"])
            if data["duration_ms"] >= slow_ms:
                slow.append({"session_id": session, "turn_id": turn, **data})
        elif kind == "correction":
            if key in corrections:
                raise ValueError("multiple correction labels for one turn")
            corrections[key] = data["category"]
        elif kind == "cut_review":
            if key in cuts:
                raise ValueError("multiple cut reviews for one turn")
            cuts[key] = data["false_cut"]
        elif kind == "gesture_played":
            gestures += 1
        elif kind == "playback":
            if data["action"] == "start":
                playback_start[session] = event["at_ms"]
            else:
                playback_ms += event["at_ms"] - playback_start.pop(session)
    completed_depths = [len(starts[s]) for s in closed if starts[s]]
    denominator = len(completed_depths)
    turn_count = sum(map(len, starts.values()))
    rate = gestures * 60000 / playback_ms if playback_ms else None
    return {
        "schema": "museum-ux-report/0.1",
        "event_count": len(timeline),
        "latency": {stage: _percentiles(values) for stage, values in sorted(stages.items())},
        "slow_threshold_ms": slow_ms,
        "slow_observations": slow,
        "corrections": {
            "labeled_turns": len(corrections),
            "observed_turns": turn_count,
            "observed_rate": len(corrections) / turn_count if turn_count else None,
            "categories": dict(Counter(corrections.values())),
        },
        "false_cut": {
            "reviewed_turns": len(cuts),
            "false_cut_turns": sum(cuts.values()),
            "rate": sum(cuts.values()) / len(cuts) if cuts else None,
        },
        "conversation": {
            "closed_sessions": denominator,
            "open_sessions": len(set(starts) - closed),
            "second_turn_sessions": sum(n >= 2 for n in completed_depths),
            "second_turn_rate": sum(n >= 2 for n in completed_depths) / denominator if denominator else None,
            "depth_histogram": dict(sorted(Counter(completed_depths).items())),
            "mean_depth": sum(completed_depths) / denominator if denominator else None,
        },
        "gestures": {
            "played_count": gestures,
            "completed_playback_ms": playback_ms,
            "incomplete_playbacks": len(playback_start),
            "per_playback_minute": rate if not playback_start else None,
            "tuning": "insufficient_data"
            if playback_start or playback_ms < 60000
            else "review_lower_frequency"
            if rate is not None and rate > 6
            else "retain_policy",
        },
        "human_ux_score": None,
        "timeline": timeline,
    }


class ProactiveCooldown:
    """Opt-in admission guard; caller must cancel/silence pending output on user activity."""

    def __init__(self, cooldown_ms: int = 60000, enabled: bool = False):
        if type(cooldown_ms) is not int or not 10000 <= cooldown_ms <= 3600000:
            raise ValueError("invalid cooldown")
        self.cooldown_ms, self.enabled = cooldown_ms, enabled
        self.last_activity: int | None = None
        self.last_clock = -1
        self.pending = False
        self._lock = threading.Lock()

    def _clock(self, now_ms: int) -> None:
        if type(now_ms) is not int or now_ms < 0 or now_ms < self.last_clock:
            raise ValueError("non-monotonic clock")
        self.last_clock = now_ms

    def user_activity(self, now_ms: int) -> bool:
        with self._lock:
            self._clock(now_ms)
            cancelled = self.pending
            self.last_activity, self.pending = now_ms, False
            return cancelled

    def reserve(self, now_ms: int, *, session_active: bool, idle: bool, consent: bool) -> bool:
        with self._lock:
            self._clock(now_ms)
            if not self.enabled or not session_active or not idle or not consent or self.pending:
                return False
            if self.last_activity is None:
                self.last_activity = now_ms
                return False
            if now_ms - self.last_activity < self.cooldown_ms:
                return False
            self.last_activity, self.pending = now_ms, True
            return True

    def finish(self, now_ms: int) -> None:
        with self._lock:
            self._clock(now_ms)
            self.last_activity, self.pending = now_ms, False


def dashboard(report: dict) -> str:
    """Local static artifact; escaped JSON, no network or executable visitor content."""

    def escape(value: object) -> str:
        return html.escape(str(value))

    def table(title: str, values: dict) -> str:
        rows = "".join("<tr><th>" + escape(k) + "</th><td>" + escape(v) + "</td></tr>" for k, v in values.items())
        return "<section><h2>" + escape(title) + "</h2><table>" + rows + "</table></section>"

    sections = "".join(
        table(title, report.get(key, {}))
        for title, key in [
            ("会话深度与第二轮", "conversation"),
            ("用户纠正", "corrections"),
            ("人工误切复核", "false_cut"),
            ("实际播放动作", "gestures"),
            ("分阶段延迟", "latency"),
        ]
    )
    content = html.escape(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False))
    return (
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">"
        "<title>博物馆 UX 评估</title><style>body{font:16px system-ui;max-width:1100px;margin:40px auto;padding:20px}"
        "section{display:inline-block;vertical-align:top;padding:16px;margin:8px;background:#f2f4f6}"
        "td,th{text-align:left;padding:6px;border-bottom:1px solid #ccc}"
        "pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f4f6;padding:20px}</style>"
        "<h1>博物馆 UX 评估</h1><p>本报告仅反映导入的评估事件。空值表示没有观测；人工体验评分需现场评估。</p>"
        + "<p>Data mode: "
        + escape(report.get("data_mode", "unverified"))
        + "</p>"
        + sections
        + "<details><summary>事件回放与完整数据</summary><pre>"
        + content
        + "</pre></details></html>"
    )
