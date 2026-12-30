"""Every number PathTune reads from Path of Building 2 must be one that it sets: a wrong name reads as 0 and nobody notices.
python tests/verify_number_names.py"""
import glob, os, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
POB = "".join(open(f, encoding="utf-8", errors="replace").read() for f in glob.glob(ROOT + "/vendor/PathOfBuilding-PoE2/src/Modules/Calc*.lua"))
OUT = r"(?:[oO]utput|globalOutput|minionOutput|\bout|\bo)"
known = set(re.findall(OUT + r"\.([A-Za-z]\w+)[^=\n]{0,60}?=(?!=)", POB)) | set(re.findall(OUT + r'\["(\w+)"\]\s*=(?!=)', POB))
# Names glued together, such as output[damageType.."Resist"]
ends = set(re.findall(r'\[[^\]\n]*\.\.\s*"(\w+)"(?:\s*\.\.\s*\w+)?\]', POB))
STARTS = "Physical|Fire|Cold|Lightning|Chaos|Life|Mana|Spirit|EnergyShield|Base|Str|Dex|Int|Req|Effective|Missing|Bleed|Ignite|Poison"
def real(k):
    return k in known or any(k.endswith(e) and re.fullmatch(f"(?:{STARTS})+", k[: -len(e)] or "Base") for e in ends)
OK = {"Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt", "Mana", "Life", "Spirit"}  # set in loops over the attributes and pools
used, glued = {}, {}
W = open(ROOT + "/engine/pathtune_worker.lua", encoding="utf-8").read()
for k in re.findall(r'"(\w+)"', re.search(r"local VITAL_KEYS = \{(.*?)\n\}", W, re.S).group(1)):
    used[k] = "VITAL_KEYS"
for f in ("pathtune_worker", "support_planner", "long_fight", "build_advice"):
    for i, line in enumerate(open(f"{ROOT}/engine/{f}.lua", encoding="utf-8"), 1):
        for k in re.findall(r"\b(?:out|o|baseOut|newOut|mainOut|mo|output|outWithout|src)\.([A-Z]\w+)", line):
            used.setdefault(k, f"{f}.lua:{i}")
        # out[elem .. "Resist"]: the ending must be one Path of Building also glues on
        for k in re.findall(r'\b(?:out|o|baseOut|newOut|mainOut|base|new|output|outWithout|src|worn)\[\w+(?:\[\d\])? \.\. "(\w+)"\]', line):
            glued.setdefault(k, f"{f}.lua:{i}")
bad = {k: v for k, v in used.items() if k not in OK and not real(k)}
bad.update({"…" + k: v for k, v in glued.items() if k not in ends and not any(x.endswith(k) for x in known)})
assert "ResistMax" not in ends
for wrong in ("FireResistMax", "Deflection", "EnemyAccuracy", "EnemyPhysicalDamage", "EnemyPhysicalOverwhelm"):
    assert not real(wrong), f"this check would miss {wrong}"
print(len(used) + len(glued), "names read,", len(bad), "unknown", bad or "")
raise SystemExit(1 if bad else 0)
