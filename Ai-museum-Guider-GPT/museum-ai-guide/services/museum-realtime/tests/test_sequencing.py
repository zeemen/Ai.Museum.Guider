"""A-zone envelope ordering: turn numbering, per-turn seq, out-of-order and replay."""

import pytest
from museum_realtime.sequencing import MemoryStore, SequenceError, TurnSequencer


def test_turn_ids_increase_and_seq_restarts_per_turn():
    sequencer = TurnSequencer()
    assert sequencer.next_seq("s") == (0, 1)  # system lane before any turn exists
    first = sequencer.open_turn("s", "trace-1")
    assert first == 1
    assert [sequencer.next_seq("s") for _ in range(3)] == [(1, 1), (1, 2), (1, 3)]
    assert sequencer.close_turn("s") == 1
    assert sequencer.next_seq("s") == (0, 2)
    second = sequencer.open_turn("s", "trace-2")
    assert second == 2
    assert sequencer.next_seq("s") == (2, 1)


def test_open_turn_refuses_to_silently_replace_an_active_turn():
    sequencer = TurnSequencer()
    sequencer.open_turn("s")
    with pytest.raises(SequenceError) as error:
        sequencer.open_turn("s")
    assert error.value.code == "turn_already_open"
    assert error.value.status == 409


def test_sessions_do_not_share_counters():
    sequencer = TurnSequencer()
    assert sequencer.open_turn("a") == 1
    assert sequencer.open_turn("b") == 1
    sequencer.next_seq("a")
    assert sequencer.next_seq("b") == (1, 1)


def test_water_marks_survive_a_new_connection_over_the_same_store():
    store = MemoryStore()
    first = TurnSequencer(store)
    first.open_turn("terminal-7")
    first.next_seq("terminal-7")
    first.next_seq("terminal-7")
    first.close_turn("terminal-7")

    # A reconnect builds a new sequencer; the session must not restart at turn 1 / seq 1.
    resumed = TurnSequencer(store)
    assert resumed.open_turn("terminal-7") == 2
    assert resumed.next_seq("terminal-7") == (2, 1)


def test_observer_separates_duplicate_from_out_of_order():
    sequencer = TurnSequencer()
    assert sequencer.observe("s", 0, 1) == "new"
    assert sequencer.observe("s", 0, 3) == "new"
    assert sequencer.observe("s", 0, 2) == "out_of_order"
    assert sequencer.observe("s", 0, 1) == "duplicate"
    assert sequencer.observe("s", 1, 1) == "new"


def test_observer_does_not_advance_the_send_side():
    sequencer = TurnSequencer()
    sequencer.observe("s", 0, 5)  # peer already sent five uplink frames
    assert sequencer.next_seq("s") == (0, 1)  # our own first downlink is still seq 1


@pytest.mark.parametrize("turn_id,seq", [(-1, 1), (0, 0), (1.0, 1), (0, "1")])
def test_observer_rejects_invalid_sequences(turn_id, seq):
    with pytest.raises(SequenceError) as error:
        TurnSequencer().observe("s", turn_id, seq)
    assert error.value.code == "invalid_sequence"


def test_replay_orders_a_shuffled_stream_and_names_every_defect():
    stream = [
        {"turn_id": 2, "seq": 1},
        {"turn_id": 1, "seq": 1},
        {"turn_id": 1, "seq": 3},
        {"turn_id": 1, "seq": 1},  # duplicate
        {"turn_id": 2, "seq": 2},
        {"turn_id": 1, "seq": 2},
        {"turn_id": 1, "seq": 4},
    ]
    ordered, issues = TurnSequencer.order(stream)
    assert [(e["turn_id"], e["seq"]) for e in ordered] == [(1, 1), (1, 2), (1, 3), (1, 4), (2, 1), (2, 2)]
    assert issues == [{"kind": "duplicate", "turn_id": 1, "seq": 1}]


def test_replay_reports_gaps_instead_of_closing_them_silently():
    ordered, issues = TurnSequencer.order([{"turn_id": 1, "seq": 1}, {"turn_id": 1, "seq": 4}])
    assert len(ordered) == 2
    assert issues == [{"kind": "gap", "turn_id": 1, "after": 1, "before": 4}]
