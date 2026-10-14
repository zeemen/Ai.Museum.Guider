from museum_realtime.models import TurnState
from museum_realtime.turn import TurnTakingEngine


def test_normal_user_turn():
    engine = TurnTakingEngine()
    assert engine.user_voice_started() == TurnState.USER_STARTING
    assert engine.user_speaking() == TurnState.USER_SPEAKING
    assert engine.user_paused() == TurnState.USER_PAUSING
    assert engine.user_finished() == TurnState.USER_FINISHED


def test_barge_in_from_ai_speaking():
    engine = TurnTakingEngine()
    engine.ai_started()
    assert engine.user_voice_started() == TurnState.USER_BARGE_IN
