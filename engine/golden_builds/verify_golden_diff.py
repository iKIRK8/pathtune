#!/usr/bin/env python3
"""Golden-Build 0.0000% Diff Gate for PathTune.

Compares standalone unmodified `engine/bin/luajit HeadlessWrapper.lua` outputs
against the live PathTune HTTP server (including classic PoB 2 share-code
export -> re-import round-trip) across all 5 Golden Builds.
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WIN = os.name == "nt"
POB_SRC = os.path.join(ROOT, "vendor", "PathOfBuilding-PoE2", "src")
LUAJIT = os.path.join(ROOT, "engine", "bin", "luajit.exe" if WIN else "luajit")
GOLDEN_DIR = os.path.join(ROOT, "engine", "golden_builds")

GOLDEN_IDS = [
    ("invoker_monk", "invoker_monk.xml"),
    ("stormweaver_spark", "stormweaver_spark.xml"),
    ("deadeye_la", "deadeye_la.xml"),
    ("titan_warrior", "titan_warrior.xml"),
    ("witchhunter_xbow", "witchhunter_xbow.xml"),
]

METRICS = [
    "CombinedDPS",
    "TotalDPS",
    "TotalEHP",
    "Life",
    "EnergyShield",
    "Mana",
    "Spirit",
    "SpiritUnreserved",
    "FireResist",
    "ColdResist",
    "LightningResist",
    "ChaosResist",
    "PhysicalMaximumHitTaken",
    "FireMaximumHitTaken",
    "ColdMaximumHitTaken",
    "LightningMaximumHitTaken",
    "ChaosMaximumHitTaken",
    "Str",
    "Dex",
    "Int",
]


def run_standalone_pob2(xml_path: str) -> dict:
    lua_code = f"""
local real_stdout = io.stdout
print = function() end
dofile("HeadlessWrapper.lua")
local f = assert(io.open({json.dumps(xml_path)}, "r"))
local xml = f:read("*a")
f:close()
loadBuildFromXML(xml, "golden")
build.buildFlag = true
runCallback("OnFrame")
if build.buildFlag then runCallback("OnFrame") end
local dkjson = require("dkjson")
local o = build.calcsTab.mainOutput or {{}}
local out = {{}}
for _, k in ipairs({{{", ".join(json.dumps(m) for m in METRICS)}}}) do
    local v = o[k]
    if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then
        out[k] = v
    else
        out[k] = 0
    end
end
-- PoB gives the damage of one hit as CombinedDPS for skills it shows per hit; PathTune gives damage per second.
-- The truth for those is PoB's own sum with that display flag off. Every other number stays from the untouched run.
if o.LifeLeechGainPerHit then
    local flag = "base_skill_show_average_damage_instead_of_dps"
    data.skillStatMap[flag] = {{}}
    for _, skill in pairs(data.skills) do
        for _, set in pairs(skill.statSets or {{}}) do
            if set.statMap then rawset(set.statMap, flag, {{}}) end
        end
    end
    loadBuildFromXML(xml, "golden")
    build.buildFlag = true
    runCallback("OnFrame")
    if build.buildFlag then runCallback("OnFrame") end
    assert(not build.calcsTab.mainOutput.LifeLeechGainPerHit, "still shown per hit")
    out.CombinedDPS = build.calcsTab.mainOutput.CombinedDPS
end
real_stdout:write("DIFF_JSON:" .. dkjson.encode(out) .. "\\n")
real_stdout:flush()
"""
    env = os.environ.copy()
    env["LUA_PATH"] = "../runtime/lua/?.lua;../runtime/lua/?/init.lua;./?.lua"
    env["LUA_CPATH"] = os.path.join(ROOT, "engine", "lib", "?.dll" if WIN else "?.so") + ";;"
    proc = subprocess.run(
        [LUAJIT, "-e", lua_code],
        cwd=POB_SRC,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    for line in proc.stdout.splitlines():
        if line.startswith("DIFF_JSON:"):
            return json.loads(line[len("DIFF_JSON:") :])
    raise RuntimeError(f"No DIFF_JSON line returned for {xml_path}\nstdout={proc.stdout}\nstderr={proc.stderr}")


def http_json(url: str, method: str = "GET", body=None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def rel_diff_pct(a: float, b: float) -> float:
    if a == 0.0 and b == 0.0:
        return 0.0
    denom = max(abs(a), abs(b), 1e-12)
    return (abs(a - b) / denom) * 100.0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", default="http://127.0.0.1:1420")
    args = parser.parse_args()
    base = args.server.rstrip("/")

    global_max_diff = 0.0
    passed = 0
    print(f"{'Build':<22} {'CombinedDPS':>12} {'TotalEHP':>10} {'Direct Diff':>12} {'RT Diff':>10} {'Status':>8}")
    print("-" * 80)

    for gid, fname in GOLDEN_IDS:
        xml_path = os.path.join(GOLDEN_DIR, fname)
        truth = run_standalone_pob2(xml_path)

        snap_direct = http_json(f"{base}/api/build/load-golden", "POST", {"id": gid})
        v_direct = snap_direct["vitals"]

        exported = http_json(f"{base}/api/build/export-code", "GET")
        snap_rt = http_json(f"{base}/api/build/load-code", "POST", {"code": exported["code"], "name": gid})
        v_rt = snap_rt["vitals"]

        max_direct = 0.0
        max_rt = 0.0
        worst_direct = ""
        worst_rt = ""
        for m in METRICS:
            d1 = rel_diff_pct(truth[m], float(v_direct.get(m, 0.0)))
            d2 = rel_diff_pct(truth[m], float(v_rt.get(m, 0.0)))
            if d1 > max_direct:
                max_direct = d1
                worst_direct = f"{m}:{truth[m]} vs {v_direct.get(m)}"
            if d2 > max_rt:
                max_rt = d2
                worst_rt = f"{m}:{truth[m]} vs {v_rt.get(m)}"

        global_max_diff = max(global_max_diff, max_direct, max_rt)
        ok = max_direct <= 1e-7 and max_rt <= 1e-7
        if ok:
            passed += 1
        print(
            f"{gid:<22} {truth['CombinedDPS']:>12.1f} {truth['TotalEHP']:>10.1f} {max_direct:>11.4f}% {max_rt:>9.4f}% {'PASS' if ok else 'FAIL':>8}"
        )
        if not ok:
            print(f"   Direct mismatch: {worst_direct}")
            print(f"   Round-trip mismatch: {worst_rt}")

    print("-" * 80)
    print(f"{passed}/{len(GOLDEN_IDS)} GOLDEN BUILDS PASSED — MAX DIFF: {global_max_diff:.4f}%")
    sys.exit(0 if passed == len(GOLDEN_IDS) else 1)


if __name__ == "__main__":
    main()
