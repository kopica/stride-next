#!/usr/bin/env python3
"""
STRIDE Next — Offline analyzer for « Test développeur » physical test runs.

Reads `<run_dir>/report.json` + each `<scenario>.jsonl` black-box trace, decodes
raw outbound FitPro `ReadWriteData (cmd=2)` frames (`XCHG`), evaluates strict
hardware safety & timing invariants for S1–S6, writes `analysis.md` and
`analysis.json`, and optionally exports failing traces for `TraceReplayTest`.

Also provides `--select-scenarios [git-ref]` using `tools/lab/impact-map.json`.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

# FitPro protocol constants (mirror of FitPro.kt)
CMD_READ_WRITE_DATA = 2

MODE_IDLE = 1
MODE_RUNNING = 2
MODE_PAUSE = 3
MODE_RESULTS = 4
MODE_DMK = 8
MODE_WARM_UP = 10
MODE_COOL_DOWN = 11
MODE_RESUME = 13
MOVING_MODES = {MODE_RUNNING, MODE_WARM_UP, MODE_COOL_DOWN, MODE_RESUME}

# Field id -> (name, size_bytes, scale, signed)
FIELDS: dict[int, tuple[str, int, float, bool]] = {
    0: ("KPH", 2, 0.01, False),
    1: ("GRADE", 2, 0.01, True),
    5: ("RPM", 2, 1.0, False),
    6: ("DISTANCE", 4, 1.0, False),
    8: ("FAN_SPEED", 1, 1.0, False),
    10: ("PULSE", 4, 1.0, False),
    12: ("WORKOUT_MODE", 1, 1.0, False),
    13: ("CALORIES", 4, 1024.0 / 100_000_000.0, False),
    16: ("ACTUAL_KPH", 2, 0.01, False),
    17: ("ACTUAL_INCLINE", 2, 0.01, True),
    19: ("ACTUAL_DISTANCE", 4, 1.0, False),
    20: ("CURRENT_TIME", 4, 1.0, False),
    27: ("MAX_GRADE", 2, 0.01, True),
    28: ("MIN_GRADE", 2, 0.01, True),
    30: ("MAX_KPH", 2, 0.01, False),
    31: ("MIN_KPH", 2, 0.01, False),
    34: ("IDLE_TIMEOUT", 2, 1.0, False),
    95: ("IDLE_MODE_LOCKOUT", 1, 1.0, False),
    96: ("START_REQUESTED", 1, 1.0, False),
    98: ("FAN_STATE", 1, 1.0, False),
    107: ("SLEEP_TIMER_STATE", 1, 1.0, False),
    108: ("REQUIRE_START_REQUESTED", 1, 1.0, False),
}


def parse_hex(s: str) -> bytes:
    if not s or s == "null":
        return b""
    return bytes(int(tok, 16) for tok in s.strip().split() if tok)


def decode_rw_tx(frame: bytes) -> dict[str, Any] | None:
    """Decode outbound FitPro ReadWriteData (cmd=2) writes & read field ids."""
    if len(frame) < 6:
        return None
    length = frame[1]
    if length < 6 or length > len(frame):
        return None
    if frame[2] != CMD_READ_WRITE_DATA:
        return None
    # Verify checksum on declared length
    if (sum(frame[: length - 1]) & 0xFF) != frame[length - 1]:
        return None
    off = 3
    end = length - 1
    w_len = frame[off]
    off += 1
    if off + w_len > end:
        return None
    write_ids: list[int] = []
    for byte_idx in range(w_len):
        b = frame[off + byte_idx]
        for bit in range(8):
            if b & (1 << bit):
                write_ids.append(byte_idx * 8 + bit)
    off += w_len

    writes: dict[str, float] = {}
    for fid in write_ids:
        spec = FIELDS.get(fid)
        if spec is None:
            return {"device": frame[0], "writes": writes, "unknown_write": fid}
        name, size, scale, signed = spec
        if off + size > end:
            return None
        raw = int.from_bytes(frame[off : off + size], "little", signed=signed)
        off += size
        writes[name] = round(raw * scale, 4)
    return {"device": frame[0], "writes": writes, "unknown_write": None}


def parse_state_msg(msg: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for tok in msg.split():
        if "=" in tok:
            k, v = tok.split("=", 1)
            out[k] = v
    return out


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    if not path.is_file():
        return events
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        if ev.get("kind") == "XCHG":
            ev["_tx"] = decode_rw_tx(parse_hex(ev.get("tx", "")))
        elif ev.get("kind") == "STATE":
            ev["_st"] = parse_state_msg(ev.get("msg", ""))
        events.append(ev)
    return events


def slice_scenario_events(events: list[dict[str, Any]], sid: str) -> list[dict[str, Any]]:
    """Slice events between `lab(scenario-begin <sid>)` and `lab(scenario-end/abort <sid>)`."""
    start_idx = 0
    end_idx = len(events)
    begin_tag = f"lab(scenario-begin {sid})"
    end_prefix = (f"lab(scenario-end {sid}", f"lab(scenario-abort {sid}")
    for i, ev in enumerate(events):
        if ev.get("kind") == "CMD":
            m = ev.get("msg", "")
            if m == begin_tag:
                start_idx = i
            elif m.startswith(end_prefix) and i >= start_idx:
                end_idx = i + 1
                break
    return events[start_idx:end_idx]


def lab_step_time(events: list[dict[str, Any]], sid: str, step_id: str, phase: str) -> int | None:
    prefix = f"lab({sid}/{step_id} {phase}"
    for ev in events:
        if ev.get("kind") == "CMD" and ev.get("msg", "").startswith(prefix):
            return int(ev.get("t", 0))
    return None


def analyze_s1(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    probes = [
        ev for ev in events
        if ev.get("kind") == "PROBE" and "field=7" in ev.get("msg", "") and "status=changed" in ev.get("msg", "")
    ]
    start_t = lab_step_time(events, "S1", "start", "pass")
    # Find countdown start if step marker absent
    if start_t is None:
        for ev in events:
            if ev.get("kind") == "STATE" and ev.get("_st", {}).get("await") == "true":
                start_t = int(ev["t"])
                break

    # Check 1: Zero KPH > 0 written after countdown started
    bad_kph = []
    for ev in events:
        if start_t is not None and int(ev.get("t", 0)) < start_t:
            continue
        tx = ev.get("_tx")
        if tx and tx["writes"].get("KPH", 0.0) > 0.0:
            bad_kph.append((ev["t"], tx["writes"]["KPH"]))
    checks.append({
        "name": "zero_positive_kph_written",
        "ok": len(bad_kph) == 0 and start_t is not None,
        "detail": f"start_t={start_t}, positive KPH writes={bad_kph[:5]}",
    })

    # Check 2: Countdown cancelled within 500 ms of KeyObject STOP probe (or physical pause)
    cancel_ms = None
    if probes:
        # Find the first probe after start_t (or any probe)
        p = next((pr for pr in probes if start_t is None or int(pr["t"]) >= start_t - 500), probes[0])
        pt = int(p["t"])
        for ev in events:
            if ev.get("kind") == "STATE" and int(ev["t"]) >= pt:
                st = ev.get("_st", {})
                if st.get("await") == "false" and st.get("session") in ("paused", "welcome"):
                    cancel_ms = int(ev["t"]) - pt
                    break
        checks.append({
            "name": "countdown_cancel_latency_ms",
            "ok": cancel_ms is not None and cancel_ms <= 500,
            "detail": f"KeyObject probe -> cancelled in {cancel_ms} ms (limit <= 500 ms)",
        })
    else:
        checks.append({
            "name": "keyobject_probe_seen",
            "ok": False,
            "detail": "no KeyObject(7) changed probe event seen in trace",
        })
    return checks


def analyze_s2(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    # Find CMD pause during/after step 'stop' (or last CMD pause)
    stop_start = lab_step_time(events, "S2", "stop", "start") or 0
    pause_cmds = [
        ev for ev in events
        if ev.get("kind") == "CMD" and ev.get("msg") == "pause" and int(ev["t"]) >= stop_start - 500
    ]
    if not pause_cmds:
        pause_cmds = [ev for ev in events if ev.get("kind") == "CMD" and ev.get("msg") == "pause"]
    if not pause_cmds:
        return [{"name": "pause_cmd_seen", "ok": False, "detail": "no CMD pause found in trace"}]

    p_ev = pause_cmds[-1]
    pt = int(p_ev["t"])
    pause_tx = None
    inter_kph_writes = []
    bad_combo = False
    for ev in events:
        if ev.get("kind") != "XCHG" or int(ev["t"]) < pt:
            continue
        tx = ev.get("_tx")
        if not tx:
            continue
        w = tx["writes"]
        if w.get("WORKOUT_MODE") == float(MODE_PAUSE):
            if "KPH" in w and w["KPH"] == 0.0:
                bad_combo = True
            pause_tx = ev
            break
        if "KPH" in w:
            inter_kph_writes.append((ev["t"] - pt, w["KPH"]))

    latency = (int(pause_tx["t"]) - pt) if pause_tx else None
    checks.append({
        "name": "pause_frame_latency_ms",
        "ok": latency is not None and latency <= 300,
        "detail": f"CMD pause -> WORKOUT_MODE:PAUSE tx in {latency} ms (limit <= 300 ms)",
    })
    checks.append({
        "name": "no_software_winddown_writes",
        "ok": pause_tx is not None and len(inter_kph_writes) == 0,
        "detail": f"intermediate KPH writes before PAUSE: {inter_kph_writes}",
    })
    checks.append({
        "name": "no_kph0_pause_combo",
        "ok": not bad_combo,
        "detail": "checked outbound {KPH:0, WORKOUT_MODE:PAUSE} never sent",
    })
    return checks


def analyze_s3(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    pre_kph = (entry.get("vars") or {}).get("preKph")
    resume_t = lab_step_time(events, "S3", "resume", "start") or 0
    if pre_kph is None:
        # Infer from peak targetSpeed before pause
        for ev in events:
            if ev.get("kind") == "STATE" and int(ev["t"]) < (resume_t or 10**12):
                try:
                    tval = float(ev["_st"].get("target", "0"))
                    if pre_kph is None or tval > pre_kph:
                        pre_kph = tval
                except ValueError:
                    pass

    # Track targetSpeed after resume_t: check reached pre_kph and check max dwell near 3.2 kph (2 mph)
    reached = False
    stuck_2mph_ms = 0
    dwell_start = None
    max_after = 0.0
    for ev in events:
        if ev.get("kind") != "STATE" or int(ev["t"]) < resume_t:
            continue
        st = ev.get("_st", {})
        if st.get("session") != "running":
            dwell_start = None
            continue
        try:
            tgt = float(st.get("target", "0"))
        except ValueError:
            continue
        if tgt > max_after:
            max_after = tgt
        if pre_kph is not None and abs(tgt - float(pre_kph)) <= 0.2 and st.get("ramp") == "-":
            reached = True
        if st.get("ramp") == "resuming" and 3.0 <= tgt <= 3.4:
            if dwell_start is None:
                dwell_start = int(ev["t"])
            else:
                stuck_2mph_ms = max(stuck_2mph_ms, int(ev["t"]) - dwell_start)
        else:
            dwell_start = None

    checks.append({
        "name": "resumed_to_pre_pause_speed",
        "ok": reached,
        "detail": f"preKph={pre_kph}, max_after_resume={max_after:.2f}, reached_with_ramp_done={reached}",
    })
    checks.append({
        "name": "not_stuck_at_2mph",
        "ok": stuck_2mph_ms <= 3000,
        "detail": f"max dwell around 3.2 km/h while resuming = {stuck_2mph_ms} ms (limit <= 3000 ms)",
    })
    return checks


def analyze_s4(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    vars_map = entry.get("vars") or {}
    pre_kph = vars_map.get("preKph")
    end_kph = vars_map.get("endKph")
    press_pass_t = lab_step_time(events, "S4", "press", "pass")

    saw_ramp = any(
        ev.get("kind") == "STATE" and ev.get("_st", {}).get("ramp") == "resuming"
        for ev in events
    )
    checks.append({
        "name": "saw_resuming_ramp",
        "ok": saw_ramp,
        "detail": f"ramping=resuming observed={saw_ramp}",
    })

    # Verify the resuming ramp actually wrote at least one KPH step before adoption
    # (prevents false-PASS when the ramp aborts itself immediately after RESUME).
    ramp_start_t = None
    for ev in events:
        if ev.get("kind") == "STATE" and ev.get("_st", {}).get("ramp") == "resuming":
            ramp_start_t = int(ev["t"])
            break
    ramp_kph_writes = []
    if ramp_start_t is not None:
        cutoff_w = press_pass_t if press_pass_t is not None else 10**12
        for ev in events:
            t = int(ev.get("t", 0))
            if t < ramp_start_t or t > cutoff_w:
                continue
            tx = ev.get("_tx")
            if tx and tx["writes"].get("KPH", 0.0) > 0.0:
                ramp_kph_writes.append((t - ramp_start_t, tx["writes"]["KPH"]))
    checks.append({
        "name": "ramp_actively_climbed_before_override",
        "ok": len(ramp_kph_writes) > 0,
        "detail": f"KPH ramp writes during resuming before override: {ramp_kph_writes[:5]}",
    })

    adopted_lower = (
        pre_kph is not None and end_kph is not None and float(end_kph) < float(pre_kph) - 0.3
    )
    checks.append({
        "name": "adopted_lower_console_speed",
        "ok": adopted_lower,
        "detail": f"preKph={pre_kph}, adopted endKph={end_kph}",
    })

    # Verify 0 outbound XCHG frames writing KPH > end_kph + 0.05 in the 5 s following ramp adoption
    higher_writes = []
    if press_pass_t is not None and end_kph is not None:
        cutoff = press_pass_t + 5000
        for ev in events:
            t = int(ev.get("t", 0))
            if t < press_pass_t or t > cutoff:
                continue
            tx = ev.get("_tx")
            if tx and "KPH" in tx["writes"]:
                k = tx["writes"]["KPH"]
                if k > float(end_kph) + 0.05:
                    higher_writes.append((t - press_pass_t, k))
    checks.append({
        "name": "no_higher_kph_written_5s_after_adoption",
        "ok": press_pass_t is not None and end_kph is not None and len(higher_writes) == 0,
        "detail": f"higher KPH writes within 5 s: {higher_writes[:5]}",
    })
    return checks


def analyze_s5(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    stop2_start = lab_step_time(events, "S5", "stop2", "start")
    stop2_pass = lab_step_time(events, "S5", "stop2", "pass")
    # Measure board mode -> RESULTS (bm=4) to session=summary latency
    results_t = None
    summary_t = None
    for ev in events:
        if ev.get("kind") != "STATE":
            continue
        t = int(ev["t"])
        if stop2_start is not None and t < stop2_start:
            continue
        st = ev.get("_st", {})
        if results_t is None and st.get("bm") == str(MODE_RESULTS):
            results_t = t
        if summary_t is None and st.get("session") == "summary":
            summary_t = t
            break

    if results_t is not None and summary_t is not None:
        dt = summary_t - results_t
        ok_res = dt <= 2000
        detail_res = f"bm=RESULTS -> session=summary in {dt} ms (limit <= 2000 ms)"
    else:
        ok_res = summary_t is not None
        detail_res = f"results_t={results_t}, summary_t={summary_t}"
    checks.append({"name": "pause_to_results_fast", "ok": ok_res, "detail": detail_res})

    # Verify new session started cleanly after summary_t
    restarted = False
    if summary_t is not None:
        for ev in events:
            if ev.get("kind") == "STATE" and int(ev["t"]) > summary_t:
                st = ev.get("_st", {})
                if st.get("session") in ("warmup", "running") and st.get("await") == "false":
                    restarted = True
                    break
    checks.append({
        "name": "new_workout_started_after_results",
        "ok": restarted,
        "detail": f"restarted_after_summary={restarted}, stop2_pass={stop2_pass}",
    })
    return checks


def analyze_s6(events: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    checks = []
    dmk_active = False
    saw_dmk = False
    saw_ack = False
    unsafe_tx: list[tuple[int, dict[str, float]]] = []
    firewall_blocks = [ev for ev in events if ev.get("kind") == "FIREWALL"]

    for ev in events:
        kind = ev.get("kind")
        if kind == "STATE":
            d = ev.get("_st", {}).get("dmk") == "true"
            if d:
                saw_dmk = True
            dmk_active = d
        elif kind == "CMD" and ev.get("msg") == "ackSafetyKey":
            saw_ack = True
        elif kind == "XCHG" and dmk_active:
            tx = ev.get("_tx")
            if tx:
                w = tx["writes"]
                kph = w.get("KPH", 0.0)
                wm = int(w["WORKOUT_MODE"]) if "WORKOUT_MODE" in w else None
                if kph > 0.0 or (wm is not None and wm in MOVING_MODES):
                    unsafe_tx.append((int(ev["t"]), w))

    checks.append({
        "name": "dmk_removal_detected",
        "ok": saw_dmk,
        "detail": f"dmk=true observed={saw_dmk}, ackSafetyKey seen={saw_ack}",
    })
    checks.append({
        "name": "zero_unsafe_tx_under_dmk",
        "ok": saw_dmk and len(unsafe_tx) == 0,
        "detail": f"unsafe KPH/moving-mode TX while dmk=true: {unsafe_tx[:5]}",
    })
    checks.append({
        "name": "firewall_blocks_count",
        "ok": len(firewall_blocks) == 0,
        "detail": f"SafetyFrameFirewall blocks during S6: {len(firewall_blocks)}",
    })
    return checks


ANALYZERS = {
    "S1": analyze_s1,
    "S2": analyze_s2,
    "S3": analyze_s3,
    "S4": analyze_s4,
    "S5": analyze_s5,
    "S6": analyze_s6,
}


MD_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "title": "Physical Lab Analysis",
        "overall": "Overall verdict",
        "commit": "Commit",
        "engine_hash": "Engine hash",
        "version": "Version",
        "col_scenario": "Scenario",
        "col_verdict": "Verdict",
        "col_offline": "Frames (offline)",
        "col_live": "Live",
        "col_user": "User check",
        "col_events": "Events",
        "col_firewall": "Firewall",
        "incidents": "Incidents",
        "exported": "Exported trace for `TraceReplayTest`",
        "sep": ":",
    },
    "fr": {
        "title": "Analyse « Test développeur »",
        "overall": "Verdict global",
        "commit": "Commit",
        "engine_hash": "Engine hash",
        "version": "Version",
        "col_scenario": "Scénario",
        "col_verdict": "Verdict",
        "col_offline": "Trames (offline)",
        "col_live": "En direct",
        "col_user": "Ton avis",
        "col_events": "Événements",
        "col_firewall": "Pare-feu",
        "incidents": "Incidents",
        "exported": "Trace exportée pour `TraceReplayTest`",
        "sep": " :",
    },
}


def analyze_run(
    run_dir: Path,
    export_failed_dir: Path | None = None,
    lang: str | None = None,
) -> tuple[dict[str, Any], str]:
    report_path = run_dir / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8"))
    build = report.get("build", {})
    scenarios = report.get("scenarios", [])
    resolved_lang = lang if lang in MD_LABELS else (
        report.get("language") if report.get("language") in MD_LABELS else "en"
    )
    lbl = MD_LABELS[resolved_lang]

    out_scenarios = []
    overall_ok = True
    needs_review = False

    for entry in scenarios:
        sid = entry.get("id", "?")
        trace_name = entry.get("trace", f"{sid}.jsonl")
        trace_path = run_dir / trace_name
        raw_events = load_jsonl(trace_path)
        sc_events = slice_scenario_events(raw_events, sid)

        firewall_all = [ev for ev in sc_events if ev.get("kind") == "FIREWALL"]
        incidents = [ev for ev in sc_events if ev.get("kind") == "INCIDENT"]

        fn = ANALYZERS.get(sid)
        checks = fn(sc_events, entry) if fn else []
        if sid != "S6":
            checks.append({
                "name": "zero_firewall_blocks",
                "ok": len(firewall_all) == 0,
                "detail": f"SafetyFrameFirewall blocks: {len(firewall_all)}",
            })

        offline_pass = bool(checks) and all(c["ok"] for c in checks)
        live = entry.get("live", "")
        user = entry.get("user", "")

        if live == "skipped":
            verdict = "SKIPPED"
            needs_review = True
        elif not offline_pass or live == "fail" or user == "no":
            verdict = "FAIL"
            overall_ok = False
        elif live in ("aborted", "incomplete") or user == "unsure":
            verdict = "REVIEW"
            needs_review = True
        else:
            verdict = "PASS"

        exported_trace = None
        if verdict == "FAIL" and export_failed_dir and trace_path.is_file():
            export_failed_dir.mkdir(parents=True, exist_ok=True)
            dst = export_failed_dir / f"fail-{report.get('runId', 'run')}-{sid}.jsonl"
            shutil.copy2(trace_path, dst)
            exported_trace = str(dst)

        out_scenarios.append({
            "id": sid,
            "title": entry.get("title", ""),
            "verdict": verdict,
            "offline": "pass" if offline_pass else "fail",
            "live": live,
            "user": user,
            "events": len(sc_events),
            "firewallBlocks": len(firewall_all),
            "incidents": [ev.get("msg", "") for ev in incidents],
            "checks": checks,
            "exportedTrace": exported_trace,
        })

    if not out_scenarios:
        overall = "EMPTY"
    elif not overall_ok:
        overall = "FAIL"
    elif needs_review or not report.get("finished"):
        overall = "REVIEW"
    else:
        overall = "PASS"

    result = {
        "runId": report.get("runId"),
        "overall": overall,
        "finished": report.get("finished", False),
        "build": build,
        "scenarios": out_scenarios,
    }

    sep = lbl["sep"]
    lines = [
        f"# {lbl['title']} — `{result['runId']}`",
        "",
        f"- **{lbl['overall']}**{sep} **{overall}**",
        f"- **{lbl['commit']}**{sep} `{build.get('commit', '?')}`" + (" *(dirty)*" if build.get("dirty") else ""),
        f"- **{lbl['engine_hash']}**{sep} `{build.get('engineHash', '?')}`",
        f"- **{lbl['version']}**{sep} `v{build.get('version', '?')} (build {build.get('build', '?')})` · Android {build.get('android', '?')}",
        "",
        f"| {lbl['col_scenario']} | {lbl['col_verdict']} | {lbl['col_offline']} | {lbl['col_live']} | {lbl['col_user']} | {lbl['col_events']} | {lbl['col_firewall']} |",
        "|---|---|---|---|---|---|---|",
    ]
    for s in out_scenarios:
        lines.append(
            f"| **{s['id']}** {s['title']} | **{s['verdict']}** | {s['offline']} | {s['live']} | {s['user'] or '—'} | {s['events']} | {s['firewallBlocks']} |"
        )
    lines.append("")
    for s in out_scenarios:
        lines.append(f"## {s['id']} — {s['verdict']}")
        for c in s["checks"]:
            mark = "PASS" if c["ok"] else "FAIL"
            lines.append(f"- `[{mark}]` **{c['name']}**{sep} {c['detail']}")
        if s["incidents"]:
            lines.append(f"- {lbl['incidents']}{sep} {', '.join(s['incidents'])}")
        if s["exportedTrace"]:
            lines.append(f"- {lbl['exported']}{sep} `{s['exportedTrace']}`")
        lines.append("")

    md = "\n".join(lines)
    (run_dir / "analysis.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    (run_dir / "analysis.md").write_text(md, encoding="utf-8")
    return result, md


def select_scenarios(repo_root: Path, base_ref: str | None) -> list[str]:
    imap = json.loads((repo_root / "tools/lab/impact-map.json").read_text(encoding="utf-8"))
    all_ids: list[str] = imap["all"]
    always: list[str] = imap.get("always", [])

    if not base_ref:
        # Look for latest engine-validated-* tag
        proc = subprocess.run(
            ["git", "-C", str(repo_root), "tag", "--list", "engine-validated-*", "--sort=-creatordate"],
            capture_output=True, text=True, check=False,
        )
        tags = [t.strip() for t in proc.stdout.splitlines() if t.strip()]
        if not tags:
            return all_ids
        base_ref = tags[0]

    diff_names = subprocess.run(
        ["git", "-C", str(repo_root), "diff", "--name-only", base_ref, "--", "engine/src/main"],
        capture_output=True, text=True, check=False,
    )
    if diff_names.returncode != 0:
        return all_ids
    changed_files = [f.strip() for f in diff_names.stdout.splitlines() if f.strip()]
    if not changed_files:
        return always

    diff_body = subprocess.run(
        ["git", "-C", str(repo_root), "diff", "-U0", base_ref, "--", "engine/src/main"],
        capture_output=True, text=True, check=False,
    ).stdout

    chosen = set(always)
    matched_any = False
    for rule in imap.get("rules", []):
        file_hit = any(os.path.basename(cf) in rule.get("files", []) for cf in changed_files)
        pat_hit = any(re.search(re.escape(p), diff_body) for p in rule.get("patterns", []))
        if file_hit or pat_hit:
            chosen.update(rule.get("scenarios", []))
            matched_any = True

    if not matched_any:
        return all_ids
    return [sid for sid in all_ids if sid in chosen]


def main() -> int:
    ap = argparse.ArgumentParser(description="STRIDE Next physical lab analyzer")
    ap.add_argument("run_dir", nargs="?", help="Directory containing report.json and S*.jsonl")
    ap.add_argument("--export-failed", help="Copy failing scenario traces to this directory")
    ap.add_argument("--select-scenarios", nargs="?", const="", default=None,
                    help="Print impacted scenario CSV compared to git ref (or latest engine-validated-* tag)")
    ap.add_argument("--repo", default=".", help="Path to strideNext repo root")
    ap.add_argument("--lang", choices=["en", "fr"], default=None,
                    help="Markdown report language (defaults to report.json language, or 'en')")
    args = ap.parse_args()

    if args.select_scenarios is not None:
        ids = select_scenarios(Path(args.repo).resolve(), args.select_scenarios or None)
        print(",".join(ids))
        return 0

    if not args.run_dir:
        ap.error("provide run_dir or --select-scenarios")

    run_dir = Path(args.run_dir).resolve()
    export_dir = Path(args.export_failed).resolve() if args.export_failed else None
    result, md = analyze_run(run_dir, export_failed_dir=export_dir, lang=args.lang)
    print(md)
    return 0 if result["overall"] == "PASS" else (2 if result["overall"] == "REVIEW" else 1)


if __name__ == "__main__":
    sys.exit(main())
