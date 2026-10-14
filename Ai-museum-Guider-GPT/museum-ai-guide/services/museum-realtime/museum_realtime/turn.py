from __future__ import annotations

from dataclasses import dataclass

from .models import TurnState


@dataclass(slots=True)
class TurnTakingEngine:
    state: TurnState = TurnState.NO_SPEECH

    def user_voice_started(self) -> TurnState:
        if self.state == TurnState.AI_SPEAKING:
            self.state = TurnState.USER_BARGE_IN
        else:
            self.state = TurnState.USER_STARTING
        return self.state

    def user_speaking(self) -> TurnState:
        self.state = TurnState.USER_SPEAKING
        return self.state

    def user_paused(self) -> TurnState:
        self.state = TurnState.USER_PAUSING
        return self.state

    def user_finished(self) -> TurnState:
        self.state = TurnState.USER_FINISHED
        return self.state

    def ai_started(self) -> TurnState:
        self.state = TurnState.AI_SPEAKING
        return self.state

    def reset(self) -> TurnState:
        self.state = TurnState.NO_SPEECH
        return self.state
