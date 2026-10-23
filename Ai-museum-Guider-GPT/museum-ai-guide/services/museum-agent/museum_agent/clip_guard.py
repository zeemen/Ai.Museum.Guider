"""Interaction 出口的 clip 红线：legacy 计划永不携带素材语义。

红线（legacy/README §隔离纪律、裁决 36-a）：`gesture` 是表演意图，不是素材引用。
视频 clip 的选择权只属于 A 区 `ReviewedClipCatalogue`（人工审核 manifest）。
B 区任何出口若出现 clip 语义字段，一律拒绝——即使未来 schema 放开了字段，
这道出口守卫也不会静默放行。A 区 canonical 契约（agent-response）中的
`avatar_plan.clip_id` 不在本守卫范围：它由 A 区 Node 在消费时逐一
`authorize`，B 区侧恒为 None（`wire_clip_catalogue_required` 已挡）。
"""

from __future__ import annotations

from typing import Any

from .contracts import AgentError

# 任何被视作"视频素材引用"的键名。命中即拒绝，不做值级判断——
# 出现这个键本身就是红线违规，与值是什么无关。
CLIP_SEMANTIC_FIELDS = frozenset(
    {
        "clip_id",
        "clip_ids",
        "clip_url",
        "clip_ref",
        "clips",
        "video_clip",
        "video_url",
        "video_ref",
        "media_clip",
        "asset_clip",
        "gesture_clip",
        "motion_clip",
    }
)


def assert_plan_has_no_clips(value: Any, *, path: str = "$") -> None:
    """Reject any clip-semantic key anywhere inside a legacy interaction plan."""
    if isinstance(value, dict):
        for key in value:
            if str(key).lower() in CLIP_SEMANTIC_FIELDS:
                raise AgentError("interaction_clip_forbidden", 409)
        for key, child in value.items():
            assert_plan_has_no_clips(child, path=f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            assert_plan_has_no_clips(child, path=f"{path}[{index}]")
