"""经 A 区 Model Gateway 访问大模型。

依据 `28` §4：**LLM 接入复用 A 区 Model Gateway，B 区通过 HTTP 调它，不在 B 区另建
供应商抽象**。所以本模块里没有 `deepseek` / `qwen` / `ark` 这类字样 —— 只有实例名，
实例名来自配置（`GUIDE_LLM_INSTANCE`，默认 `deepseek-chat`，见 `10` 总表 §7 #21）。

失败一律 fail-closed：抛 ``AgentError``，**绝不返回空字符串冒充成功**。
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Protocol
from urllib.parse import urlparse

import httpx

from .contracts import AgentError

DEFAULT_BASE_URL = "http://127.0.0.1:8099"
DEFAULT_INSTANCE = "deepseek-chat"
DEFAULT_TIMEOUT_SECONDS = 30.0

#: A 区桥的稳定错误码 → 本层错误码。**不折叠**，否则「密钥没配」会被误判成「网关崩了」。
_UPSTREAM_CODES = {
    "bridge_unauthorized": ("llm_bridge_unauthorized", 502),
    "credential_missing": ("llm_credential_missing", 503),
    "provider_unauthorized": ("llm_credential_missing", 503),
    "provider_not_found": ("llm_instance_not_found", 500),
    "instance_unspecified": ("llm_instance_unspecified", 500),
    "model_unresolved": ("llm_instance_not_found", 500),
    "capability_unsupported": ("llm_capability_unsupported", 500),
    "transport_timeout": ("llm_timeout", 504),
    "provider_http_error": ("llm_upstream_error", 502),
    "transport_failed": ("llm_unavailable", 503),
    "response_invalid": ("llm_invalid_response", 502),
    "response_not_json": ("llm_invalid_response", 502),
}


@dataclass(frozen=True)
class LlmReply:
    text: str
    usage: dict = field(default_factory=dict)
    trace: dict = field(default_factory=dict)


class Llm(Protocol):
    """生成层只依赖这个协议 —— 测试与离线演示都替换它，不打真实网络。"""

    def generate(
        self, *, system: str = "", prompt: str, temperature: float = 0.2, max_tokens: int = 2000
    ) -> LlmReply: ...


class GatewayLLM:
    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        *,
        token: str = "",
        instance: str = DEFAULT_INSTANCE,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        transport: httpx.BaseTransport | None = None,
    ):
        parsed = urlparse(base_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("Invalid model gateway configuration")
        if not isinstance(instance, str) or not instance:
            raise ValueError("GUIDE_LLM_INSTANCE must be a non-empty string")
        self.instance = instance
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {token}"} if token else {},
            timeout=timeout,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
        )

    def generate(self, *, system: str = "", prompt: str, temperature: float = 0.2, max_tokens: int = 2000) -> LlmReply:
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("prompt must be a non-empty string")
        payload = {
            "instance": self.instance,
            "prompt": prompt,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if system:
            payload["system"] = system
        try:
            response = self.client.post("v1/generate", json=payload)
        except httpx.HTTPError as exc:
            raise AgentError("llm_unavailable", 503) from exc

        if response.status_code >= 400:
            code, status = self._map_error(response)
            raise AgentError(code, status)
        try:
            body = response.json()
        except ValueError as exc:
            raise AgentError("llm_invalid_response", 502) from exc
        if not isinstance(body, dict) or not isinstance(body.get("text"), str):
            raise AgentError("llm_invalid_response", 502)
        return LlmReply(
            text=body["text"],
            usage=body.get("usage") or {},
            trace=body.get("trace") or {},
        )

    @staticmethod
    def _map_error(response: httpx.Response) -> tuple[str, int]:
        code = ""
        try:
            body = response.json()
            error = body.get("error") if isinstance(body, dict) else None
            if isinstance(error, dict):
                code = str(error.get("code") or "")
            elif isinstance(error, str):
                code = ""
        except ValueError:
            pass
        if code in _UPSTREAM_CODES:
            return _UPSTREAM_CODES[code]
        if response.status_code in (401, 403):
            return ("llm_bridge_unauthorized", 502)
        if response.status_code == 504:
            return ("llm_timeout", 504)
        return ("llm_unavailable", 503)

    def close(self):
        self.client.close()


def llm_from_env(env: dict | None = None, *, transport: httpx.BaseTransport | None = None) -> GatewayLLM:
    """按 12-factor 从环境装配。默认值只为「本机开发能直接跑」，生产必须显式配置。"""
    source = os.environ if env is None else env
    try:
        timeout = float(source.get("GUIDE_LLM_TIMEOUT_S", DEFAULT_TIMEOUT_SECONDS))
    except (TypeError, ValueError) as exc:
        raise ValueError("GUIDE_LLM_TIMEOUT_S must be a number") from exc
    return GatewayLLM(
        source.get("MODEL_GATEWAY_URL", DEFAULT_BASE_URL),
        token=source.get("MODEL_GATEWAY_TOKEN", ""),
        instance=source.get("GUIDE_LLM_INSTANCE", DEFAULT_INSTANCE),
        timeout=timeout,
        transport=transport,
    )
