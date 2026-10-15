from __future__ import annotations

import json

from .contracts import ROOT, AgentError
from .explanation import AnswerLengthController, ExplanationCompiler


def load_policy():
    return json.loads((ROOT / "config/exhibition-policy.json").read_text())


class NavigationSpeechPlanner:
    def __init__(self, policy, length):
        self.policy, self.length = policy, length

    def render(self, route, budget):
        if route["status"] != "found":
            return None
        text = (
            self.policy["copy"]["at_origin"].format(destination=route["destination"]["label"])
            if not route["steps"]
            else self.policy["copy"]["route"].format(
                landmarks="、".join(step["landmark"] for step in route["steps"]),
                destination=route["destination"]["label"],
                distance=route["distance_m"],
            )
        )
        if route["demo"]:
            text = self.policy["copy"]["demo"] + text
        return text if self.length.fits([{"text": text, "pause_after_ms": 0}], budget) else None


class ExhibitionSkills:
    def __init__(self, supervisor):
        self.supervisor = supervisor
        self.policy = load_policy()
        self.length = AnswerLengthController(supervisor.explanation_policy)
        self.navigation = NavigationSpeechPlanner(self.policy, self.length)

    def response(self, name, key, status="NEED_CLARIFICATION"):
        return self.supervisor.result(name, self.policy["copy"][key], status)

    def run(self, name, request, snapshot, principal):
        if name == "CompareExhibits":
            return self.compare(request, snapshot)
        scoped = {key: snapshot["space"][key] for key in ("museum_id", "gallery_id")}
        budget = request.get("constraints", {}).get("max_duration_ms", 30000)
        if name == "Navigate":
            resolved = self.supervisor.tools.call(
                "poi.resolve", {**scoped, "text": request["input"]["text"]}, principal
            )
            if resolved["status"] != "resolved":
                return self.response(name, "poi_clarify")
            route = self.route(scoped, snapshot, resolved["items"][0]["poi_id"], principal)
            if route["revision"] != resolved["revision"]:
                raise AgentError("exhibition_changed_during_resolution", 409)
            if route["status"] != "found":
                return self.response(name, "route_unknown", "NO_EVIDENCE")
            text = self.navigation.render(route, budget)
            if text is None:
                return self.response(name, "route_long")
            return self.supervisor.result(name, text, "PARTIAL_SUCCESS" if route["demo"] else "SUCCESS")
        pois = self.supervisor.tools.call("poi.list", scoped, principal)
        exhibit = snapshot["exhibit"]
        excluded = {exhibit["entity_id"], exhibit["previous_entity_id"]}
        excluded.update(turn["entity_id"] for turn in snapshot["conversation"]["turns"])
        candidates = []
        for poi in pois["items"]:
            if poi["kind"] != "exhibit" or poi["entity_id"] in excluded:
                continue
            route = self.route(scoped, snapshot, poi["poi_id"], principal)
            if route["status"] == "found" and route["revision"] == pois["revision"]:
                candidates.append((route["distance_m"], poi["poi_id"], poi, route))
        if not candidates:
            return self.response(name, "recommend_unknown", "NO_EVIDENCE")
        _, _, poi, route = min(candidates, key=lambda item: (item[0], item[1]))
        text = self.policy["copy"]["recommend"].format(label=poi["label"], distance=route["distance_m"])
        if route["demo"]:
            text = self.policy["copy"]["demo"] + text
        return self.supervisor.result(name, text, "PARTIAL_SUCCESS" if route["demo"] else "SUCCESS")

    def facility(self, request, snapshot, principal, kind):
        name = "FacilityQuery"
        scoped = {key: snapshot["space"][key] for key in ("museum_id", "gallery_id")}
        result = self.supervisor.tools.call("facility.query", {**scoped, "kind": kind}, principal)
        if len(result["items"]) != 1:
            return self.response(name, "poi_clarify")
        route = self.route(scoped, snapshot, result["items"][0]["poi_id"], principal)
        if route["revision"] != result["revision"]:
            raise AgentError("exhibition_changed_during_resolution", 409)
        if route["status"] != "found":
            return self.response(name, "route_unknown", "NO_EVIDENCE")
        text = self.navigation.render(route, request.get("constraints", {}).get("max_duration_ms", 30000))
        if text is None:
            return self.response(name, "route_long")
        return self.supervisor.result(name, text, "PARTIAL_SUCCESS" if route["demo"] else "SUCCESS")

    def route(self, scoped, snapshot, poi_id, principal):
        return self.supervisor.tools.call(
            "route.plan",
            {
                **scoped,
                "terminal_id": snapshot["terminal_id"],
                "to_poi_id": poi_id,
                "accessible_only": snapshot["visitor"]["preferences"].get("accessible_only") is True,
            },
            principal,
        )

    def compare(self, request, snapshot):
        owner = self.supervisor
        focus = owner.focus.extract(request["input"]["text"])
        if focus.goal == "cause":
            return owner.fallback("CompareExhibits", "causal", "UNSUPPORTED")
        if len(focus.predicates) != 1:
            return self.response("CompareExhibits", "compare_clarify")
        reference = owner.context.call(
            "reference.resolve_snapshot",
            {
                "session_id": request["session_id"],
                "snapshot_id": snapshot["snapshot_id"],
                "text": request["input"]["text"],
            },
        )
        if (
            reference.get("snapshot_id") != snapshot["snapshot_id"]
            or reference.get("status") != "resolved"
            or len(reference.get("entity_ids", [])) != 2
        ):
            return self.response("CompareExhibits", "compare_clarify")
        plans = []
        compiler = ExplanationCompiler(owner.knowledge, owner.explanation_policy)
        for entity_id in reference["entity_ids"]:
            exhibit = owner.knowledge.call("exhibit.get", {"identifier": entity_id})
            if any(exhibit[key] != snapshot["space"][key] for key in ("museum_id", "gallery_id")):
                raise AgentError("comparison_exhibit_outside_scope", 403)
            plans.extend(compiler.planner.compile(entity_id, focus))
        conflict = next((p for p in plans if p["evidence"]["status"] == "CONFLICT"), None)
        if conflict:
            return owner.fallback(
                "CompareExhibits",
                "conflict",
                evidence={
                    "status": "CONFLICT",
                    "evidence_ids": conflict["evidence"]["evidence_ids"],
                    "confidence": None,
                },
            )
        if len(plans) != 2 or any(
            p["evidence"]["status"] != "CONFIRMED" or p["focus"] in p["avoid_topics"] for p in plans
        ):
            return self.response("CompareExhibits", "compare_unknown", "NO_EVIDENCE")
        predicate = focus.predicates[0]
        text = self.policy["copy"]["compare"].format(
            focus=owner.explanation_policy["labels"][predicate],
            current=plans[0]["facts"][0]["value"],
            previous=plans[1]["facts"][0]["value"],
        )
        budget = min(
            request.get("constraints", {}).get("max_duration_ms", 30000), *(p["max_duration_ms"] for p in plans)
        )
        if not self.length.fits([{"text": text, "pause_after_ms": 0}], budget):
            return self.response("CompareExhibits", "compare_clarify")
        ids = list(dict.fromkeys(i for p in plans for fact in p["facts"] for i in fact["evidence_ids"]))
        return owner.result(
            "CompareExhibits", text, evidence={"status": "CONFIRMED", "evidence_ids": ids, "confidence": None}
        )
