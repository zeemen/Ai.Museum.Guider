from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum


class TurnState(StrEnum):
    NO_SPEECH = "NO_SPEECH"
    USER_STARTING = "USER_STARTING"
    USER_SPEAKING = "USER_SPEAKING"
    USER_PAUSING = "USER_PAUSING"
    USER_FINISHED = "USER_FINISHED"
    AI_SPEAKING = "AI_SPEAKING"
    USER_BARGE_IN = "USER_BARGE_IN"


@dataclass(frozen=True, slots=True)
class ASRPartial:
    text: str
    confidence: float | None = None
    is_final: bool = False


@dataclass(frozen=True, slots=True)
class SpeechChunk:
    segment_id: str
    text: str
    is_final: bool = False
