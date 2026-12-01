from __future__ import annotations

from typing import Any, Dict, TypedDict

from langgraph.graph import END, StateGraph

from backend.agents.access import run_access_agent
from backend.agents.damage import run_damage_agent
from backend.agents.exposure import run_exposure_agent
from backend.agents.geo import run_geo_agent
from backend.agents.planner import run_planner_agent
from backend.agents.rain import run_rain_agent
from backend.agents.reporter import run_reporter_agent
from backend.agents.risk import run_risk_agent
from backend.agents.vision import run_vision_agent
from backend.case_file import create_initial_case_file


class CaseState(TypedDict):
    case_file: Dict[str, Any]
    rerun_from: str


def _wrap(fn):
    def node(state: CaseState) -> CaseState:
        cf = state["case_file"]
        if cf.get("halted"):
            return state
        cf = fn(cf)
        return {"case_file": cf, "rerun_from": state["rerun_from"]}
    return node


def build_orchestrator_graph():
    g = StateGraph(CaseState)
    g.add_node("vision", _wrap(run_vision_agent))
    g.add_node("geo", _wrap(run_geo_agent))
    g.add_node("damage", _wrap(run_damage_agent))
    g.add_node("access", _wrap(run_access_agent))
    g.add_node("exposure", _wrap(run_exposure_agent))
    g.add_node("rain", _wrap(run_rain_agent))
    g.add_node("risk", _wrap(run_risk_agent))
    g.add_node("planner", _wrap(run_planner_agent))
    g.add_node("reporter", _wrap(run_reporter_agent))

    g.set_entry_point("vision")
    g.add_edge("vision", "geo")
    g.add_edge("geo", "damage")
    g.add_edge("damage", "access")
    g.add_edge("access", "exposure")
    g.add_edge("exposure", "rain")
    g.add_edge("rain", "risk")
    g.add_edge("risk", "planner")
    g.add_edge("planner", "reporter")
    g.add_edge("reporter", END)
    return g.compile()


GRAPH = build_orchestrator_graph()


def run_full_pipeline(case_file: Dict[str, Any] | None = None) -> Dict[str, Any]:
    cf = case_file or create_initial_case_file()
    cf["activity_log"] = [{
        "agent": "Orchestrator",
        "timestamp": cf["metadata"]["generated_at"],
        "summary": "Orchestrator started LangGraph sequence: Vision -> Geo -> Damage -> Access -> Exposure -> Rain -> Risk -> Planner -> Reporter.",
    }]
    result = GRAPH.invoke({"case_file": cf, "rerun_from": "vision"})
    return result["case_file"]


def rerun_downstream(case_file: Dict[str, Any], trigger: str) -> Dict[str, Any]:
    """
    Re-runs Access, Rain, Risk, Planner, and Reporter when new data
    (what-if rain slider, live Open-Meteo, or field reporter pin) arrives.
    """
    case_file["activity_log"].append({
        "agent": "Orchestrator",
        "timestamp": case_file["metadata"]["generated_at"],
        "summary": f"Orchestrator triggered downstream re-run ({trigger}): Access -> Rain -> Risk -> Planner -> Reporter.",
    })
    cf = run_access_agent(case_file)
    cf = run_rain_agent(cf)
    cf = run_risk_agent(cf)
    cf = run_planner_agent(cf)
    cf = run_reporter_agent(cf)
    return cf
