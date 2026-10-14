from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator

from .models import ASRPartial, SpeechChunk


class AudioSource(ABC):
    @abstractmethod
    def frames(self) -> AsyncIterator[bytes]:
        """Yield PCM frames from the active audio source."""
        raise NotImplementedError


class ASRGateway(ABC):
    @abstractmethod
    def transcribe(self, frames: AsyncIterator[bytes]) -> AsyncIterator[ASRPartial]:
        """Stream partial/final ASR results."""
        raise NotImplementedError


class TTSGateway(ABC):
    @abstractmethod
    def synthesize(self, chunks: AsyncIterator[SpeechChunk]) -> AsyncIterator[bytes]:
        """Stream synthesized PCM/audio bytes."""
        raise NotImplementedError

    @abstractmethod
    async def stop(self) -> None:
        """Stop synthesis/playback as quickly as possible."""
        raise NotImplementedError
