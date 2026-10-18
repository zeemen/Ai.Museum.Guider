"""A-zone session/turn sequence allocator.

The frozen envelope in ``contracts/events/event-envelope.schema.json`` requires an
integer ``turn_id`` plus a ``seq`` that is monotonic **within that turn**. This
module owns those two numbers so no caller invents them, and it keeps the water
marks across connections on purpose: a reconnecting terminal must not restart at
``seq=0`` and let a late frame from the previous connection win.

Two identities are deliberately separate:

* envelope ``turn_id`` -- integer position of the turn inside the session (0 = system).
* payload ``turn_ref``  -- the internal opaque id used to correlate ASR/TTS work.

Naming them differently is the point: one integer and one opaque string sharing a
name would be the hardest kind of drift to debug.
"""

from __future__ import annotations

import threading
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field


class SequenceError(ValueError):
    """Stable-code error, mirroring the AgentError convention in this service."""

    def __init__(self, code: str, status: int = 409) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


@dataclass
class _Turn:
    turn_id: int
    trace_id: str | None
    seq: int = 0
    seen: set[int] = field(default_factory=set)


@dataclass
class _State:
    last_turn_id: int = 0
    current: _Turn | None = None
    system_seq: int = 0
    turns: dict[int, _Turn] = field(default_factory=dict)
    # Receive side is deliberately separate from the send water marks: an uplink frame
    # and a downlink frame both use turn_id=0 for control traffic, and letting one
    # advance the other's counter would make every second connection look out of order.
    rx: dict[int, set[int]] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "last_turn_id": self.last_turn_id,
            "current": (
                None
                if self.current is None
                else {"turn_id": self.current.turn_id, "trace_id": self.current.trace_id, "seq": self.current.seq}
            ),
            "system_seq": self.system_seq,
            "turns": {
                str(t.turn_id): {"trace_id": t.trace_id, "seq": t.seq, "seen": sorted(t.seen)}
                for t in self.turns.values()
            },
            "rx": {str(turn_id): sorted(seqs) for turn_id, seqs in self.rx.items()},
        }

    @classmethod
    def from_dict(cls, value: Mapping) -> "_State":
        state = cls(last_turn_id=int(value.get("last_turn_id", 0)), system_seq=int(value.get("system_seq", 0)))
        for key, turn in (value.get("turns") or {}).items():
            state.turns[int(key)] = _Turn(
                turn_id=int(key),
                trace_id=turn.get("trace_id"),
                seq=int(turn.get("seq", 0)),
                seen={int(s) for s in turn.get("seen", [])},
            )
        for key, seqs in (value.get("rx") or {}).items():
            state.rx[int(key)] = {int(s) for s in seqs}
        current = value.get("current")
        if current:
            turn_id = int(current["turn_id"])
            turn = state.turns.get(turn_id) or _Turn(turn_id, current.get("trace_id"))
            turn.seq = int(current.get("seq", turn.seq))
            state.current = turn
        return state


class MemoryStore:
    """Process-local store. Swap for a Redis-backed one when sessions outlive a process."""

    def __init__(self) -> None:
        self._data: dict[str, dict] = {}

    def load(self, session_id: str) -> dict | None:
        value = self._data.get(session_id)
        return None if value is None else dict(value)

    def save(self, session_id: str, state: dict) -> None:
        self._data[session_id] = dict(state)

    def drop(self, session_id: str) -> None:
        self._data.pop(session_id, None)


class TurnSequencer:
    """Allocates envelope ``turn_id`` / ``seq`` per session, safely across connections."""

    def __init__(self, store: MemoryStore | None = None, *, max_turns: int = 4096) -> None:
        self._store = store or MemoryStore()
        self._lock = threading.RLock()
        self._max_turns = max_turns

    # -- internal ---------------------------------------------------------

    def _load(self, session_id: str) -> _State:
        if not isinstance(session_id, str) or not session_id:
            raise SequenceError("invalid_session_id", 400)
        raw = self._store.load(session_id)
        return _State() if raw is None else _State.from_dict(raw)

    def _save(self, session_id: str, state: _State) -> None:
        if len(state.turns) > self._max_turns:
            # Keep the newest turns only; the water mark that matters for de-dup is
            # the current one, and unbounded growth in a long-lived terminal is worse.
            for turn_id in sorted(state.turns)[: len(state.turns) - self._max_turns]:
                state.turns.pop(turn_id, None)
        self._store.save(session_id, state.to_dict())

    # -- writer side ------------------------------------------------------

    def open_turn(self, session_id: str, trace_id: str | None = None) -> int:
        """Start a new turn and return its integer id. Refuses to silently replace one."""
        with self._lock:
            state = self._load(session_id)
            if state.current is not None:
                raise SequenceError("turn_already_open")
            state.last_turn_id += 1
            turn = _Turn(turn_id=state.last_turn_id, trace_id=trace_id)
            state.turns[turn.turn_id] = turn
            state.current = turn
            self._save(session_id, state)
            return turn.turn_id

    def close_turn(self, session_id: str) -> int | None:
        """End the active turn. Later business events must open a new one."""
        with self._lock:
            state = self._load(session_id)
            closed = None if state.current is None else state.current.turn_id
            state.current = None
            self._save(session_id, state)
            return closed

    def next_seq(self, session_id: str) -> tuple[int, int]:
        """Return ``(turn_id, seq)`` for the next outgoing event.

        Falls back to the system lane (``turn_id=0``) when no turn is open; system
        events get their own monotonic counter instead of borrowing a turn's.
        """
        with self._lock:
            state = self._load(session_id)
            if state.current is None:
                state.system_seq += 1
                self._save(session_id, state)
                return 0, state.system_seq
            turn = state.current
            turn.seq += 1
            turn.seen.add(turn.seq)
            self._save(session_id, state)
            return turn.turn_id, turn.seq

    # -- reader side ------------------------------------------------------

    def observe(self, session_id: str, turn_id: int, seq: int) -> str:
        """Classify an inbound event: ``new`` / ``duplicate`` / ``out_of_order``.

        Read-only with respect to the allocator's own counters; this only records what
        the peer already sent, so one direction can never advance the other's ``seq``.
        """
        if type(turn_id) is not int or turn_id < 0 or type(seq) is not int or seq < 1:
            raise SequenceError("invalid_sequence", 400)
        with self._lock:
            state = self._load(session_id)
            seen = state.rx.setdefault(turn_id, set())
            if seq in seen:
                return "duplicate"
            highest = max(seen) if seen else 0
            seen.add(seq)
            self._save(session_id, state)
            return "new" if seq > highest else "out_of_order"

    # -- replay -----------------------------------------------------------

    @staticmethod
    def order(events: Iterable[Mapping]) -> tuple[list[Mapping], list[dict]]:
        """Sort a captured stream by ``(turn_id, seq)``; report duplicates and gaps.

        Replay must be order-independent: a reconnecting client may hand back frames
        out of order, and the acceptance is that the reconstructed stream is monotonic
        and every gap is named rather than silently closed.
        """
        ordered = sorted(events, key=lambda e: (int(e["turn_id"]), int(e["seq"])))
        result: list[Mapping] = []
        issues: list[dict] = []
        last: dict[int, int] = {}
        seen: dict[int, set[int]] = {}
        for item in ordered:
            turn_id, seq = int(item["turn_id"]), int(item["seq"])
            bucket = seen.setdefault(turn_id, set())
            if seq in bucket:
                issues.append({"kind": "duplicate", "turn_id": turn_id, "seq": seq})
                continue
            previous = last.get(turn_id)
            if previous is not None and seq != previous + 1:
                issues.append({"kind": "gap", "turn_id": turn_id, "after": previous, "before": seq})
            bucket.add(seq)
            last[turn_id] = seq
            result.append(item)
        return result, issues

    def snapshot(self, session_id: str) -> dict:
        with self._lock:
            return self._load(session_id).to_dict()
