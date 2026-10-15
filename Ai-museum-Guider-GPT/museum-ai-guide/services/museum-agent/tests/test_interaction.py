from __future__ import annotations

import copy
import xml.etree.ElementTree as ET
from itertools import pairwise

import pytest
from museum_agent.contracts import AgentError, validate
from museum_agent.interaction import (
    DeicticConsistencyChecker,
    InteractionDirector,
    InteractionPlayback,
    PronunciationDictionary,
    SubtitleFormatter,
    display_units,
    load_policy,
    validate_interaction,
)


def response(text="材质是青铜。", *, status="SUCCESS", evidence="CONFIRMED", action=None):
    return {
        "schema": "museum-response-plan/1.0",
        "response_id": "response-1",
        "session_id": "session-1",
        "skill_id": "ExplainExhibit",
        "status": status,
        "speech": {
            "language": "zh-CN",
            "streaming": True,
            "segments": [{"segment_id": "s1", "text": text, "priority": "answer", "pause_after_ms": 180}],
        },
        "avatar": {"emotion": "neutral", "gesture": "idle", "gaze_target": "visitor"},
        "actions": [action] if action else [],
        "evidence": {
            "status": evidence,
            "evidence_ids": ["synthetic-assertion"] if evidence == "CONFIRMED" else [],
            "confidence": None,
        },
        "context_updates": [],
    }


def media():
    return {"kind": "execution_receipt", "tool": "media.show", "status": "EXECUTED", "media_id": "synthetic-media"}


def stop():
    return {"kind": "execution_receipt", "tool": "conversation.stop", "status": "EXECUTED"}


@pytest.mark.parametrize(
    ("status", "emotion"),
    [
        ("SUCCESS", "friendly"),
        ("PARTIAL_SUCCESS", "neutral"),
        ("NEED_CLARIFICATION", "curious"),
        ("NO_EVIDENCE", "empathetic"),
        ("TOOL_FAILED", "empathetic"),
        ("NOT_ALLOWED", "neutral"),
        ("UNSUPPORTED", "neutral"),
        ("ERROR", "serious"),
    ],
)
def test_status_emotions_are_bounded(status, emotion):
    director = InteractionDirector()
    result = director.prepare(response(status=status, evidence="UNKNOWN"))
    assert result["avatar"]["emotion"] == emotion
    assert result["avatar"]["gesture"] == "idle"
    validate("agent/response-plan.schema.json", result)


@pytest.mark.parametrize("side", ["left", "right"])
def test_bound_media_gesture_gaze_and_speech_agree(side):
    word = "左" if side == "left" else "右"
    director = InteractionDirector(layout={"screen_side": side})
    result = director.prepare(response("请看" + word + "侧的屏幕。", evidence="UNKNOWN", action=media()))
    assert result["avatar"]["gesture"] == "point_" + side
    assert result["avatar"]["gaze_target"] == "screen_" + side
    assert director.plan(result)["cues"][0]["gesture"] == "point_" + side


def test_unbound_media_never_infers_direction():
    director = InteractionDirector()
    result = director.prepare(response("图片已显示。", evidence="UNKNOWN", action=media()))
    assert result["avatar"]["gesture"] == "idle"
    assert result["avatar"]["gaze_target"] == "visitor"


@pytest.mark.parametrize("budget", [1000, 30000])
def test_spatial_mismatch_retains_receipt_and_never_speaks_wrong_side(budget):
    director = InteractionDirector(layout={"screen_side": "right"})
    original = response("请看左侧。", evidence="UNKNOWN", action=media())
    result = director.prepare(original, budget)
    assert result["actions"] == original["actions"]
    assert result["status"] == "PARTIAL_SUCCESS"
    assert result["follow_up"]["kind"] == "spatial_binding_required"
    assert "左" not in "".join(s["text"] for s in result["speech"]["segments"])
    assert result["avatar"]["gesture"] == "idle"
    assert director.plan(result)["duration_ms"] <= budget


def test_facility_direction_without_binding_requests_clarification():
    result = InteractionDirector().prepare(response("卫生间在您的右侧。", evidence="UNKNOWN"))
    assert result["status"] == "NEED_CLARIFICATION"
    assert result["evidence"]["status"] == "UNKNOWN"


@pytest.mark.parametrize(
    ("text", "gesture", "gaze"),
    [
        ("请看右边", "point_left", "screen_right"),
        ("请看左边", "point_left", "screen_right"),
        ("请看左右两边", "point_right", "screen_left"),
        ("图片已显示", "point_left", "screen_left"),
    ],
)
def test_checker_rejects_contradictory_targets(text, gesture, gaze):
    with pytest.raises(AgentError):
        DeicticConsistencyChecker().check(text, gesture, gaze, {"screen_side": "right"})


def test_idle_gesture_with_correct_screen_gaze_is_consistent():
    DeicticConsistencyChecker().check("请看右边。", "idle", "screen_right", {"screen_side": "right"})


def test_source_location_name_is_not_a_direction_command():
    result = InteractionDirector().prepare(response("发现地点是右玉县。"))
    assert result["speech"]["segments"][0]["text"] == "发现地点是右玉县。"


def test_repeated_segments_do_not_wave_continuously():
    director = InteractionDirector()
    source = response()
    source["speech"]["segments"] = [
        {"segment_id": f"s{i}", "text": "青铜。", "priority": "explanation", "pause_after_ms": 180} for i in range(15)
    ]
    prepared = director.prepare(source)
    plan = director.plan(prepared)
    gestures = [cue for cue in plan["cues"] if cue["gesture"] != "idle"]
    assert len(gestures) < len(plan["cues"]) / 2
    assert all(b["start_ms"] >= a["start_ms"] + a["gesture_duration_ms"] + 4000 for a, b in pairwise(gestures))
    assert [s["gesture"] for s in prepared["speech"]["segments"]] == [c["gesture"] for c in plan["cues"]]


def test_stop_clears_speech_cues_subtitles_and_markup():
    director = InteractionDirector()
    prepared = director.prepare(response("这段不应继续播报", action=stop()))
    plan = director.plan(prepared)
    assert prepared["speech"]["segments"] == []
    assert prepared["avatar"]["gesture"] == "idle"
    assert plan["stop_requested"] is True
    assert plan["duration_ms"] == 0
    assert plan["cues"] == plan["subtitles"] == []
    assert plan["speech_markup"]["value"] == "<speak></speak>"


def test_playback_interrupt_blocks_late_cues_and_captions():
    director = InteractionDirector()
    plan = director.plan(director.prepare(response("这是一段合成测试讲解内容。")))
    playback = InteractionPlayback("session-1")
    playback.expect(plan["response_id"])
    assert playback.start(plan)
    assert playback.advance("response-1", 0)
    assert playback.captions
    playback.interrupt("response-1")
    assert not playback.captions and not playback.caption_queue
    assert playback.advance("response-1", 1000) == []
    assert playback.state["gesture"] == "idle"
    assert not playback.start(plan)


def test_old_interrupt_and_replayed_start_cannot_cancel_new_response():
    director = InteractionDirector()
    old = director.plan(director.prepare(response()))
    new = copy.deepcopy(old)
    new["response_id"] = "response-2"
    playback = InteractionPlayback("session-1")
    playback.expect(old["response_id"])
    playback.start(old)
    playback.expect(new["response_id"])
    playback.start(new)
    playback.interrupt("response-1")
    assert not playback.start(old)
    assert playback.advance("response-1", 0) == []
    assert playback.advance("response-2", 0)


def test_gesture_and_subtitle_expire_even_without_another_cue():
    director = InteractionDirector()
    plan = director.plan(director.prepare(response("这段合成测试语音需要几秒钟。")))
    playback = InteractionPlayback("session-1")
    playback.expect(plan["response_id"])
    playback.start(plan)
    playback.advance("response-1", 0)
    assert playback.state["gesture"] == "explain"
    playback.advance("response-1", 1000)
    assert playback.state["gesture"] == "idle"
    playback.advance("response-1", plan["duration_ms"])
    assert playback.current is None and not playback.captions


def test_late_tick_does_not_replay_expired_motion():
    director = InteractionDirector()
    plan = director.plan(director.prepare(response("这段合成讲解还未结束。")))
    playback = InteractionPlayback("session-1")
    playback.expect(plan["response_id"])
    playback.start(plan)
    due = playback.advance("response-1", 1000)
    assert due[0]["gesture"] == "idle"
    assert playback.advance("response-1", 500) == []


def test_session_scope_is_enforced_in_reference_consumer():
    director = InteractionDirector()
    plan = director.plan(director.prepare(response()))
    with pytest.raises(AgentError, match="interaction_session_mismatch"):
        InteractionPlayback("another-session").start(plan)


@pytest.mark.parametrize(
    "text",
    [
        "青铜器的合成字幕。" * 15,
        'Demo <script> & "text"',
        "e\u0301" * 50,
        "👩\u200d🔬" * 50,
        "👋🏽" * 50,
        "🇨🇳" * 50,
        "第一行\n第二行\r\n第三行",
    ],
)
def test_subtitle_pages_preserve_text_and_bound_lines(text):
    policy = load_policy()
    result = SubtitleFormatter(policy).format("s1", text, 0, 30000)
    rendered = "".join("".join(page["lines"]) for page in result)
    assert rendered == text.replace("\r\n", " ").replace("\n", " ").replace("\r", " ")
    assert all(len(page["lines"]) <= 2 for page in result)
    assert all(len(display_units(line)) <= 18 for page in result for line in page["lines"])
    assert result[0]["start_ms"] == 0 and result[-1]["end_ms"] == 30000
    assert all(a["end_ms"] == b["start_ms"] for a, b in pairwise(result))


def test_pronunciation_is_escaped_and_does_not_rewrite_subtitles():
    dictionary = PronunciationDictionary(
        [
            {"term": "Demo", "ipa": "dɛmo", "source_ids": ["fixture-source"], "approved": True},
            {"term": "DemoLong", "ipa": "dɛmolɔŋ", "source_ids": ["fixture-source"], "approved": True},
        ]
    )
    director = InteractionDirector(dictionary=dictionary)
    text = 'DemoLong & Demo <break time="9999ms"/>'
    prepared = director.prepare(response(text), 30000)
    plan = director.plan(prepared)
    root = ET.fromstring(plan["speech_markup"]["value"])
    phonemes = root.findall("phoneme")
    assert [p.text for p in phonemes] == ["DemoLong", "Demo"]
    assert [b.attrib["time"] for b in root.findall("break")] == ["180ms"]
    assert "".join("".join(s["lines"]) for s in plan["subtitles"]) == text
    assert prepared["speech"]["segments"][0]["text"] == text


def test_unapproved_pronunciation_is_ignored():
    dictionary = PronunciationDictionary(
        [{"term": "Demo", "ipa": "wrong", "source_ids": ["fixture-source"], "approved": False}]
    )
    assert dictionary.markup("Demo") == "Demo"


def test_duplicate_pronunciation_is_rejected():
    record = {"term": "Demo", "ipa": "dɛmo", "source_ids": ["fixture-source"], "approved": True}
    with pytest.raises(AgentError, match="duplicate_pronunciation"):
        PronunciationDictionary([record, record])


@pytest.mark.parametrize("character", ["\x00", "\x01", "\ud800"])
def test_invalid_xml_characters_are_rejected(character):
    with pytest.raises(AgentError, match="invalid_ssml_character"):
        PronunciationDictionary([]).markup(character)


@pytest.mark.parametrize(
    "mutation", ["negative-time", "overlap", "duplicate-cue", "subtitle-outside", "stopped-output"]
)
def test_semantically_invalid_timeline_is_rejected(mutation):
    director = InteractionDirector()
    plan = director.plan(director.prepare(response("足够长的合成测试字幕。")))
    if mutation == "negative-time":
        plan["cues"][0]["start_ms"] = -1
    elif mutation == "overlap":
        cue = copy.deepcopy(plan["cues"][0])
        cue["cue_id"] = "c2"
        cue["segment_id"] = "s2"
        plan["cues"].append(cue)
    elif mutation == "duplicate-cue":
        plan["cues"].append(copy.deepcopy(plan["cues"][0]))
    elif mutation == "subtitle-outside":
        plan["subtitles"][0]["end_ms"] += 1000
    else:
        plan["stop_requested"] = True
    with pytest.raises(AgentError):
        validate_interaction(plan)


def test_cross_response_cooldown_is_enforced_by_consumer():
    now = [0]
    director = InteractionDirector()
    first = director.plan(director.prepare(response("这是一段合成测试讲解。")))
    second = copy.deepcopy(first)
    second["response_id"] = "response-2"
    playback = InteractionPlayback("session-1", clock_ms=lambda: now[0])
    playback.expect(first["response_id"])
    playback.start(first)
    assert playback.advance("response-1", 0)[0]["gesture"] == "explain"
    now[0] = 1000
    playback.expect(second["response_id"])
    playback.start(second)
    assert playback.advance("response-2", 0)[0]["gesture"] == "idle"


def test_gateway_dictionary_requires_explicit_ipa_and_approved_sources():
    class Gateway:
        def __init__(self, review="approved", source_type="catalog"):
            self.review, self.source_type = review, source_type

        def call(self, operation, payload):
            if operation == "term.list":
                return [
                    {"canonical": "Demo", "pronunciation": "ipa:dɛmo", "source_ids": ["fixture-source"]},
                    {"canonical": "未标注音标", "pronunciation": "demo", "source_ids": ["fixture-source"]},
                ]
            assert operation == "source.get"
            return {"review_status": self.review, "source_type": self.source_type}

    assert "<phoneme" in PronunciationDictionary.from_gateway(Gateway()).markup("Demo")
    assert "<phoneme" not in PronunciationDictionary.from_gateway(Gateway(review="rejected")).markup("Demo")
    assert "<phoneme" not in PronunciationDictionary.from_gateway(Gateway(source_type="demo")).markup("Demo")


def test_dictionary_publication_does_not_silently_truncate_terms():
    class Gateway:
        def call(self, operation, payload):
            return [{}] * 500

    with pytest.raises(AgentError, match="requires_pagination"):
        PronunciationDictionary.from_gateway(Gateway())


def test_avatar_fixtures_cli_produces_reproducible_report(tmp_path):
    import json
    import subprocess
    import sys

    from museum_agent.contracts import ROOT

    output = tmp_path / "avatar-report.json"
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/run_interaction_fixtures.py"), "--output", str(output)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads(output.read_text())
    assert report["case_count"] == report["passed"] == 18
    assert report["failed"] == 0
    assert report["ue5_build"] is None
    assert report["real_avatar_naturalness"] is None


@pytest.mark.parametrize(
    "markup",
    [
        '<audio src="https://invalid.test/audio"/>',
        '<speak><audio src="https://invalid.test/audio"/></speak>',
        '<speak><break time="9999ms"/></speak>',
        '<speak><phoneme alphabet="unknown" ph="x">Demo</phoneme></speak>',
        "<speak>",
        '<!DOCTYPE speak [<!ENTITY x "test">]><speak>&x;</speak>',
    ],
)
def test_protocol_rejects_unsafe_or_unsupported_ssml(markup):
    director = InteractionDirector()
    plan = director.plan(director.prepare(response()))
    plan["speech_markup"]["value"] = markup
    with pytest.raises(AgentError, match="invalid_interaction_ssml"):
        validate_interaction(plan)


@pytest.mark.parametrize("tick", [-1, True, 0.5])
def test_consumer_requires_nonnegative_integer_milliseconds(tick):
    with pytest.raises(AgentError, match="invalid_interaction_clock"):
        InteractionPlayback("session-1").advance("response-1", tick)


def test_empty_segment_does_not_consume_gesture_cooldown():
    director = InteractionDirector()
    original = response()
    original["speech"]["segments"].insert(
        0, {"segment_id": "empty", "text": "", "priority": "answer", "pause_after_ms": 0}
    )
    prepared = director.prepare(original)
    assert prepared["speech"]["segments"][0]["gesture"] == "idle"
    assert director.plan(prepared)["cues"][0]["gesture"] == "explain"


def test_unseen_out_of_order_response_cannot_replace_expected_response():
    director = InteractionDirector()
    old = director.plan(director.prepare(response()))
    new = copy.deepcopy(old)
    new["response_id"] = "response-2"
    playback = InteractionPlayback("session-1")
    assert not playback.start(old)
    playback.expect("response-2")
    assert playback.start(new)
    assert not playback.start(old)
    assert playback.current == "response-2"
