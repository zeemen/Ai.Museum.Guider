from __future__ import annotations

import copy
import json
import math
import re
import time
import unicodedata
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape, quoteattr

from .contracts import ROOT, AgentError, validate


def load_policy():
    return json.loads((ROOT / "config/interaction-policy.json").read_text())


class PronunciationDictionary:
    def __init__(self, records):
        validate(
            "interaction/pronunciation-dictionary.schema.json",
            {"schema": "museum-pronunciation-dictionary/0.1", "entries": records},
        )
        self.records: dict[str, dict] = {}
        for record in records:
            if not record.get("approved"):
                continue
            term, ipa = record.get("term"), record.get("ipa")
            if (
                not isinstance(term, str)
                or not term.strip()
                or not isinstance(ipa, str)
                or not ipa.strip()
                or not record.get("source_ids")
            ):
                raise AgentError("invalid_pronunciation_record")
            if term in self.records:
                raise AgentError("duplicate_pronunciation_term")
            self.records[term] = copy.deepcopy(record)

    @classmethod
    def from_gateway(cls, gateway):
        records = []
        terms = gateway.call("term.list", {"limit": 500, "offset": 0})
        # Publish an explicitly bounded dictionary; do not silently omit later pages.
        if len(terms) >= 500:
            raise AgentError("pronunciation_registry_requires_pagination")
        for term in terms:
            pronunciation = term["pronunciation"]
            if not pronunciation.startswith("ipa:"):
                continue
            sources = [gateway.call("source.get", {"identifier": sid}) for sid in term["source_ids"]]
            if not sources or any(s["review_status"] != "approved" or s["source_type"] == "demo" for s in sources):
                continue
            records.append(
                {
                    "term": term["canonical"],
                    "ipa": pronunciation[4:],
                    "source_ids": term["source_ids"],
                    "approved": True,
                }
            )
        return cls(records)

    def markup(self, text):
        def xml_text(value):
            return all(
                ord(char) in (9, 10, 13)
                or 0x20 <= ord(char) <= 0xD7FF
                or 0xE000 <= ord(char) <= 0xFFFD
                or 0x10000 <= ord(char) <= 0x10FFFF
                for char in value
            )

        if not xml_text(text) or any(
            not xml_text(record["ipa"]) or not xml_text(term) for term, record in self.records.items()
        ):
            raise AgentError("invalid_ssml_character")
        if not self.records:
            return escape(text)
        pattern = re.compile("|".join(re.escape(term) for term in sorted(self.records, key=len, reverse=True)))
        parts, position = [], 0
        for match in pattern.finditer(text):
            parts.append(escape(text[position : match.start()]))
            record = self.records[match.group()]
            parts.append(f'<phoneme alphabet="ipa" ph={quoteattr(record["ipa"])}>{escape(match.group())}</phoneme>')
            position = match.end()
        parts.append(escape(text[position:]))
        return "".join(parts)


class PauseMarkup:
    def __init__(self, dictionary):
        self.dictionary = dictionary

    def render(self, speech):
        parts = ["<speak>"]
        for segment in speech["segments"]:
            parts.append(self.dictionary.markup(segment["text"]))
            if segment["pause_after_ms"]:
                parts.append(f'<break time="{segment["pause_after_ms"]}ms"/>')
        parts.append("</speak>")
        return "".join(parts)


class SpeechDirector:
    def __init__(self, policy):
        self.policy = policy

    def duration(self, text, speed=1.0):
        return math.ceil(len(text) * 1000 / (self.policy["characters_per_second"] * speed))

    def prepare(self, speech, budget):
        result = copy.deepcopy(speech)
        result["speed"] = self.policy["speed"]
        for segment in result["segments"]:
            segment["pause_after_ms"] = min(segment["pause_after_ms"], self.policy["max_pause_ms"])
        duration = sum(self.duration(s["text"], result["speed"]) + s["pause_after_ms"] for s in result["segments"])
        excess = max(0, duration - budget)
        for segment in reversed(result["segments"]):
            removed = min(excess, segment["pause_after_ms"])
            segment["pause_after_ms"] -= removed
            excess -= removed
        if excess:
            raise AgentError("interaction_duration_exceeded")
        return result


class GestureScheduler:
    def __init__(self, policy):
        self.policy = policy

    def schedule(self, cues):
        result, available_at = [], 0
        for cue in cues:
            cue = copy.deepcopy(cue)
            if cue["end_ms"] <= cue["start_ms"]:
                cue["gesture"] = "idle"
            if cue["gesture"] != "idle":
                if cue["start_ms"] < available_at:
                    cue["gesture"] = "idle"
                else:
                    available_at = (
                        cue["start_ms"] + self.policy["gesture_duration_ms"] + self.policy["gesture_cooldown_ms"]
                    )
            cue["gesture_duration_ms"] = (
                min(self.policy["gesture_duration_ms"], cue["end_ms"] - cue["start_ms"])
                if cue["gesture"] != "idle"
                else 0
            )
            result.append(cue)
        return result


class GazeController:
    def __init__(self, layout=None):
        self.layout = copy.deepcopy(layout or {})
        if set(self.layout) - {"screen_side"} or self.layout.get("screen_side") not in (None, "left", "right"):
            raise AgentError("invalid_spatial_binding")

    def media_target(self):
        side = self.layout.get("screen_side")
        return ("point_" + side, "screen_" + side) if side else ("idle", "visitor")


class DeicticConsistencyChecker:
    def check(self, text, gesture, gaze, layout):
        mentioned = set()
        for side, word in (("left", "左"), ("right", "右")):
            if re.search(r"(?:请看|看向|指向|往|向|在您(?:的)?)(?:您(?:的)?)?" + word + r"(?:边|侧|方|手边)?", text):
                mentioned.add(side)
        bound = layout.get("screen_side")
        point_side = gesture.removeprefix("point_") if gesture in ("point_left", "point_right") else None
        gaze_side = gaze.removeprefix("screen_") if gaze in ("screen_left", "screen_right") else None
        if gaze in ("direction_left", "direction_right"):
            raise AgentError("unbound_direction_target")
        if len(mentioned) > 1 or (
            mentioned and (mentioned != {bound} or point_side not in (None, bound) or gaze_side != bound)
        ):
            raise AgentError("deictic_mismatch")
        if (point_side or gaze_side) and (point_side not in (None, bound) or gaze_side != bound or not bound):
            raise AgentError("unbound_direction_target")


def display_units(text):
    units: list[str] = []
    for char in text:
        if units and (unicodedata.combining(char) or char in ("\ufe0f", "\u200d") or units[-1].endswith("\u200d")):
            units[-1] += char
        else:
            units.append(char)
    return units


class SubtitleFormatter:
    def __init__(self, policy):
        self.policy = policy

    def format(self, segment_id, text, start_ms, end_ms):
        units = display_units(text.replace("\r\n", " ").replace("\n", " ").replace("\r", " "))
        if not units:
            return []
        width, height = self.policy["subtitle_line_chars"], self.policy["subtitle_max_lines"]
        capacity, result = width * height, []
        for offset in range(0, len(units), capacity):
            page = units[offset : offset + capacity]
            result.append(
                {
                    "segment_id": segment_id,
                    "start_ms": start_ms + (end_ms - start_ms) * offset // len(units),
                    "end_ms": start_ms + (end_ms - start_ms) * min(offset + capacity, len(units)) // len(units),
                    "lines": ["".join(page[i : i + width]) for i in range(0, len(page), width)],
                }
            )
        return result


class InteractionDirector:
    def __init__(self, policy=None, *, layout=None, dictionary=None):
        self.policy = copy.deepcopy(policy or load_policy())
        validate("interaction/policy.schema.json", self.policy)
        self.gaze = GazeController(layout)
        self.speech = SpeechDirector(self.policy)
        self.gestures = GestureScheduler(self.policy)
        self.subtitles = SubtitleFormatter(self.policy)
        self.markup = PauseMarkup(dictionary or PronunciationDictionary(self.policy["pronunciations"]))
        self.consistency = DeicticConsistencyChecker()

    def stopped(self, response):
        return any(
            a.get("kind") == "execution_receipt"
            and a.get("tool") == "conversation.stop"
            and a.get("status") == "EXECUTED"
            for a in response["actions"]
        )

    def prepare(self, response, budget=30000):
        validate("agent/response-plan.schema.json", response)
        response = copy.deepcopy(response)
        emotion = self.policy["emotion_by_status"][response["status"]]
        gesture, gaze = "idle", "visitor"
        if self.stopped(response):
            response["speech"]["segments"] = []
            emotion = "neutral"
        elif any(
            a.get("kind") == "execution_receipt" and a.get("tool") == "media.show" and a.get("status") == "EXECUTED"
            for a in response["actions"]
        ):
            gesture, gaze = self.gaze.media_target()
        elif response["evidence"]["status"] == "CONFIRMED" and response["status"] in ("SUCCESS", "PARTIAL_SUCCESS"):
            gesture = "explain"
        text = "".join(s["text"] for s in response["speech"]["segments"])
        if not text:
            gesture, gaze = "idle", "visitor"
        try:
            self.consistency.check(text, gesture, gaze, self.gaze.layout)
        except AgentError:
            text = self.policy["spatial_fallback"]
            if self.speech.duration(text) > budget:
                text = self.policy["short_spatial_fallback"]
            if self.speech.duration(text) > budget:
                text = ""
            response["speech"]["segments"] = (
                [{"segment_id": "spatial-clarification", "text": text, "priority": "follow_up", "pause_after_ms": 0}]
                if text
                else []
            )
            response["status"] = "PARTIAL_SUCCESS" if response["actions"] else "NEED_CLARIFICATION"
            response["evidence"] = {"status": "UNKNOWN", "evidence_ids": [], "confidence": None}
            response["follow_up"] = {"kind": "spatial_binding_required"}
            gesture, gaze, emotion = "idle", "visitor", "neutral"
        response["avatar"] = {"emotion": emotion, "gesture": gesture, "gaze_target": gaze}
        response["speech"] = self.speech.prepare(response["speech"], budget)
        offset, candidates = 0, []
        for segment in response["speech"]["segments"]:
            end = offset + self.speech.duration(segment["text"], response["speech"]["speed"])
            candidates.append({"start_ms": offset, "end_ms": end, "gesture": gesture})
            offset = end + segment["pause_after_ms"]
        scheduled = self.gestures.schedule(candidates)
        for segment, cue in zip(response["speech"]["segments"], scheduled, strict=True):
            segment["gesture"], segment["gaze_target"] = cue["gesture"], gaze
        validate("agent/response-plan.schema.json", response)
        return response

    def plan(self, response):
        validate("agent/response-plan.schema.json", response)
        cues: list[dict] = []
        subtitles: list[dict] = []
        offset = 0
        seen = set()
        for segment in response["speech"]["segments"]:
            if segment["segment_id"] in seen:
                raise AgentError("duplicate_speech_segment")
            seen.add(segment["segment_id"])
            end = offset + self.speech.duration(segment["text"], response["speech"].get("speed", 1))
            if segment["text"]:
                cues.append(
                    {
                        "cue_id": f"cue-{len(cues) + 1}",
                        "segment_id": segment["segment_id"],
                        "start_ms": offset,
                        "end_ms": end,
                        **response["avatar"],
                        "gesture": segment.get("gesture", response["avatar"]["gesture"]),
                        "gaze_target": segment.get("gaze_target", response["avatar"]["gaze_target"]),
                    }
                )
                subtitles.extend(self.subtitles.format(segment["segment_id"], segment["text"], offset, end))
            offset = end + segment["pause_after_ms"]
        cues = self.gestures.schedule(cues)
        for cue in cues:
            self.consistency.check(
                "".join(s["text"] for s in response["speech"]["segments"]),
                cue["gesture"],
                cue["gaze_target"],
                self.gaze.layout,
            )
        result = {
            "schema": "museum-interaction-plan/0.1",
            "response_id": response["response_id"],
            "session_id": response["session_id"],
            "policy_version": self.policy["version"],
            "cancel_on_interrupt": True,
            "stop_requested": self.stopped(response),
            "timing": "estimated",
            "duration_ms": offset,
            "cues": cues,
            "subtitles": subtitles,
            "speech_markup": {"format": "ssml", "value": self.markup.render(response["speech"])},
            "speech_settings": {
                "language": response["speech"]["language"],
                "speed": response["speech"].get("speed", 1),
                "voice_id": response["speech"].get("voice_id"),
            },
        }
        validate_interaction(result)
        return result


def validate_interaction(plan):
    validate("interaction/interaction-plan.schema.json", plan)
    markup = plan["speech_markup"]["value"]
    if "<!DOCTYPE" in markup.upper() or "<!ENTITY" in markup.upper():
        raise AgentError("invalid_interaction_ssml")
    try:
        root = ET.fromstring(markup)
    except ET.ParseError as exc:
        raise AgentError("invalid_interaction_ssml") from exc
    if root.tag != "speak" or root.attrib:
        raise AgentError("invalid_interaction_ssml")
    for node in root.iter():
        if node is root:
            continue
        if list(node):
            raise AgentError("invalid_interaction_ssml")
        if (
            node.tag == "phoneme"
            and set(node.attrib) == {"alphabet", "ph"}
            and node.attrib["alphabet"] == "ipa"
            and node.attrib["ph"]
        ):
            continue
        if (
            node.tag == "break"
            and set(node.attrib) == {"time"}
            and re.fullmatch(r"(?:[0-9]{1,3}|1000)ms", node.attrib["time"])
        ):
            continue
        raise AgentError("invalid_interaction_ssml")
    if plan["stop_requested"] and (
        plan["cues"] or plan["subtitles"] or plan["duration_ms"] or list(root) or (root.text or "").strip()
    ):
        raise AgentError("stopped_interaction_has_output")
    ids, segments, previous_end = set(), {}, 0
    for cue in plan["cues"]:
        if cue["cue_id"] in ids or cue["segment_id"] in segments:
            raise AgentError("duplicate_interaction_cue")
        if not previous_end <= cue["start_ms"] < cue["end_ms"] <= plan["duration_ms"]:
            raise AgentError("invalid_interaction_timing")
        if cue["gesture_duration_ms"] > cue["end_ms"] - cue["start_ms"] or (
            cue["gesture"] == "idle" and cue["gesture_duration_ms"]
        ):
            raise AgentError("invalid_gesture_duration")
        ids.add(cue["cue_id"])
        segments[cue["segment_id"]] = cue
        previous_end = cue["end_ms"]
    previous_end = 0
    for subtitle in plan["subtitles"]:
        cue = segments.get(subtitle["segment_id"])
        if (
            cue is None
            or not cue["start_ms"] <= subtitle["start_ms"] < subtitle["end_ms"] <= cue["end_ms"]
            or subtitle["start_ms"] < previous_end
        ):
            raise AgentError("invalid_subtitle_timing")
        if any(len(display_units(line)) > 30 for line in subtitle["lines"]):
            raise AgentError("subtitle_line_too_wide")
        previous_end = subtitle["end_ms"]


class InteractionPlayback:
    """Protocol reference consumer. It never executes devices or synthesizes speech."""

    def __init__(self, session_id, *, clock_ms=None):
        self.clock_ms = clock_ms or (lambda: int(time.monotonic() * 1000))
        self.epoch_ms = self.clock_ms()
        self.last_gesture_end_ms = -10000
        self.cooldown_ms = load_policy()["gesture_cooldown_ms"]
        self.session_id, self.current = session_id, None
        self.expected: str | None = None
        self.seen = set()
        self.pending = []
        self.elapsed = -1
        self.duration_ms = 0
        self.gesture_end_ms = 0
        self.caption_queue: list[dict] = []
        self.captions: list[str] = []
        self.state = {"gesture": "idle", "gaze_target": "visitor", "emotion": "neutral"}

    def expect(self, response_id):
        if not isinstance(response_id, str) or not response_id or len(response_id) > 200:
            raise AgentError("invalid_expected_response")
        if response_id != self.expected:
            self.interrupt(self.current)
        self.expected = response_id

    def start(self, plan):
        validate_interaction(plan)
        if plan["session_id"] != self.session_id:
            raise AgentError("interaction_session_mismatch", 403)
        if plan["response_id"] != self.expected or plan["response_id"] in self.seen:
            return False
        if len(self.seen) >= 1024:
            raise AgentError("interaction_playback_capacity")
        self.seen.add(plan["response_id"])
        self.current = None if plan["stop_requested"] else plan["response_id"]
        self.pending = copy.deepcopy(plan["cues"]) if self.current else []
        self.elapsed = -1
        self.epoch_ms = self.clock_ms()
        self.duration_ms = plan["duration_ms"]
        self.gesture_end_ms = 0
        self.caption_queue = copy.deepcopy(plan["subtitles"]) if self.current else []
        self.captions = []
        self.state = {"gesture": "idle", "gaze_target": "visitor", "emotion": "neutral"}
        return True

    def interrupt(self, response_id):
        if response_id == self.current:
            self.current, self.pending = None, []
            self.caption_queue, self.captions = [], []
            self.gesture_end_ms = 0
            self.state = {"gesture": "idle", "gaze_target": "visitor", "emotion": "neutral"}

    def advance(self, response_id, elapsed_ms):
        if type(elapsed_ms) is not int or elapsed_ms < 0:
            raise AgentError("invalid_interaction_clock")
        if response_id != self.current or elapsed_ms < self.elapsed:
            return []
        self.elapsed = elapsed_ms
        if elapsed_ms >= self.duration_ms:
            self.interrupt(response_id)
            return []
        if elapsed_ms >= self.gesture_end_ms:
            self.state["gesture"] = "idle"
        while self.caption_queue and self.caption_queue[0]["end_ms"] <= elapsed_ms:
            self.caption_queue.pop(0)
        self.captions = (
            self.caption_queue[0]["lines"][:]
            if self.caption_queue and self.caption_queue[0]["start_ms"] <= elapsed_ms
            else []
        )
        due = []
        while self.pending and self.pending[0]["start_ms"] <= elapsed_ms:
            cue = self.pending.pop(0)
            if cue["end_ms"] <= elapsed_ms:
                continue
            if elapsed_ms >= cue["start_ms"] + cue["gesture_duration_ms"] or (
                cue["gesture"] != "idle" and self.epoch_ms + elapsed_ms < self.last_gesture_end_ms + self.cooldown_ms
            ):
                cue["gesture"], cue["gesture_duration_ms"] = "idle", 0
            if cue["gesture"] != "idle":
                self.last_gesture_end_ms = self.epoch_ms + cue["start_ms"] + cue["gesture_duration_ms"]
            self.state = {key: cue[key] for key in ("gesture", "gaze_target", "emotion")}
            self.gesture_end_ms = cue["start_ms"] + cue["gesture_duration_ms"]
            due.append(cue)
        return due
