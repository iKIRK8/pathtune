-- PathTune Headless PoB 2 Engine Worker (NDJSON over stdin/stdout)
-- Runs against the UNMODIFIED vendor/PathOfBuilding-PoE2 codebase using LuaJIT 2.1 (2026 commit 2460b3ff).
-- CWD MUST be vendor/PathOfBuilding-PoE2/src.

local rpc_out = io.stdout
local real_print = print
local function log_err(...)
	local parts = {}
	for i = 1, select("#", ...) do
		parts[i] = tostring(select(i, ...))
	end
	io.stderr:write(table.concat(parts, "\t") .. "\n")
	io.stderr:flush()
end
print = log_err

-- Capture startup time using OS clock before PoB loads
local boot_t0 = os.clock()

dofile("HeadlessWrapper.lua")

-- Redirect PoB console output to stderr so stdout carries ONLY NDJSON frames
ConPrintf = function(fmt, ...)
	local ok, msg = pcall(string.format, tostring(fmt or ""), ...)
	io.stderr:write((ok and msg or tostring(fmt)) .. "\n")
	io.stderr:flush()
end
ConPrintTable = function() end
ConClear = function() end

-- High-resolution monotonic millisecond clock shim (Headless _SimpleGraphic.def.lua returns 0)
GetTime = function()
	return math.floor(os.clock() * 1000)
end

-- Zlib FFI shims for Deflate / Inflate (Headless _SimpleGraphic.def.lua returns "")
local ffi_ok, ffi = pcall(require, "ffi")
if ffi_ok then
	ffi.cdef[[
		typedef unsigned char Bytef;
		typedef unsigned long uLong;
		typedef unsigned int uInt;
		typedef void *voidpf;
		typedef struct z_stream_s {
			const Bytef *next_in;
			uInt avail_in;
			uLong total_in;
			Bytef *next_out;
			uInt avail_out;
			uLong total_out;
			const char *msg;
			void *state;
			voidpf zalloc;
			voidpf zfree;
			voidpf opaque;
			int data_type;
			uLong adler;
			uLong reserved;
		} z_stream;
		const char *zlibVersion(void);
		int deflateInit2_(z_stream *strm, int level, int method, int windowBits, int memLevel, int strategy, const char *version, int stream_size);
		int deflate(z_stream *strm, int flush);
		int deflateEnd(z_stream *strm);
		int inflateInit2_(z_stream *strm, int windowBits, const char *version, int stream_size);
		int inflate(z_stream *strm, int flush);
		int inflateEnd(z_stream *strm);
	]]
	local z_ok, z = pcall(function()
		if ffi.os == "Windows" then
			return ffi.load("zlib1")
		else
			local ok, lib = pcall(ffi.load, "z")
			if ok then return lib end
			return ffi.load("libz.so.1")
		end
	end)
	if z_ok and z then
		local Z_OK = 0
		local Z_STREAM_END = 1
		local Z_FINISH = 4
		local Z_NO_FLUSH = 0
		local Z_DEFLATED = 8
		local Z_DEFAULT_STRATEGY = 0
		local Z_DEFAULT_COMPRESSION = -1
		local zver = z.zlibVersion()
		local strm_size = ffi.sizeof("z_stream")

		Deflate = function(data, isGzip)
			if type(data) ~= "string" then return nil, "expected string" end
			local strm = ffi.new("z_stream")
			local wbits = isGzip and (15 + 16) or 15
			local ret = z.deflateInit2_(strm, Z_DEFAULT_COMPRESSION, Z_DEFLATED, wbits, 8, Z_DEFAULT_STRATEGY, zver, strm_size)
			if ret ~= Z_OK then return nil, "deflateInit2_ failed: " .. tostring(ret) end
			local out_cap = math.max(128, math.floor(#data * 1.1) + 64)
			local chunks = {}
			strm.next_in = ffi.cast("const Bytef *", data)
			strm.avail_in = #data
			repeat
				local buf = ffi.new("Bytef[?]", out_cap)
				strm.next_out = buf
				strm.avail_out = out_cap
				ret = z.deflate(strm, Z_FINISH)
				local produced = out_cap - strm.avail_out
				if produced > 0 then
					chunks[#chunks + 1] = ffi.string(buf, produced)
				end
			until ret ~= Z_OK
			z.deflateEnd(strm)
			if ret ~= Z_STREAM_END then
				return nil, "deflate failed: " .. tostring(ret)
			end
			return table.concat(chunks)
		end

		Inflate = function(data)
			if type(data) ~= "string" then return nil, "expected string" end
			local strm = ffi.new("z_stream")
			-- 15 + 32 enables automatic zlib/gzip header detection
			local ret = z.inflateInit2_(strm, 15 + 32, zver, strm_size)
			if ret ~= Z_OK then return nil, "inflateInit2_ failed: " .. tostring(ret) end
			local out_cap = math.max(1024, #data * 4)
			local chunks = {}
			strm.next_in = ffi.cast("const Bytef *", data)
			strm.avail_in = #data
			repeat
				local buf = ffi.new("Bytef[?]", out_cap)
				strm.next_out = buf
				strm.avail_out = out_cap
				ret = z.inflate(strm, Z_NO_FLUSH)
				local produced = out_cap - strm.avail_out
				if produced > 0 then
					chunks[#chunks + 1] = ffi.string(buf, produced)
				end
			until ret ~= Z_OK or strm.avail_in == 0 and strm.avail_out > 0
			z.inflateEnd(strm)
			if ret ~= Z_STREAM_END then
				return nil, "inflate failed: " .. tostring(ret)
			end
			return table.concat(chunks)
		end
	end
end

local dkjson = require("dkjson")
local ConfigOptions = require("Modules.ConfigOptions")
local BuildExportPoE2 = require("Modules.BuildExportPoE2")

-- Helper: strip PoB inline color codes like ^7, ^xE05030, ^x123456
local function stripColorCodes(s)
	if type(s) ~= "string" then return "" end
	s = s:gsub("%^x%x%x%x%x%x%x", "")
	s = s:gsub("%^%d", "")
	return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function num(v)
	if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then
		return v
	end
	return 0
end

-- For skills PoB shows per hit, its CombinedDPS is the damage of one hit without bleed, poison or ignite, so attack speed counted
-- for nothing. PoB still works out each part per second; this adds them up the way it does for every other skill.
local function perSecond(out)
	if not out then return 0 end
	if not out.LifeLeechGainPerHit then return num(out.CombinedDPS) end
	local rate = num(out.HitSpeed) > 0 and out.HitSpeed or num(out.Speed)
	local reserved = num(out.ReservationDpsMultiplier)
	return (num(out.TotalDPS) + num(out.TotalDotDPS) + num(out.ImpaleDPS) * rate) * math.max(1, num(out.CullMultiplier)) * (reserved > 0 and reserved or 1)
end

-- Damage of the main skill (B27). For minion skills PoB 2 keeps the minion's own damage in out.Minion:
-- it is the damage of ONE minion, added the same way PoB 2 does when it sorts gems by Combined DPS.
local function minionDps(out)
	return perSecond(out and out.Minion)
end

local function dpsOf(out)
	if not out then return 0 end
	local own = perSecond(out)
	return (own > 0 and own or num(out.TotalDPS)) + minionDps(out)
end

-- Whose crit, speed and hits count: when only the minion deals damage, the player's own numbers are those of the summoning spell
local function hitter(out)
	if out and out.Minion and perSecond(out) <= 0 and num(out.TotalDPS) <= 0 and minionDps(out) > 0 then return out.Minion end
	return out or {}
end

-- Life, Mana or Energy Shield that comes back per second while hitting (leech and gain on hit). PoB gives no rate for skills it
-- shows per hit, so it is worked out from PoB's own parts, with the slower of its two speeds.
local function gainOf(out, res)
	if not out then return 0 end
	if out[res .. "LeechGainRate"] or not out[res .. "LeechGainPerHit"] then return num(out[res .. "LeechGainRate"]) end
	local speed = num(out.Speed)
	if num(out.HitSpeed) > 0 then speed = math.min(speed, out.HitSpeed) end
	local hits, rate = speed * num(out.HitChance) / 100, 0
	if num(out[res .. "LeechAmountPerHit"]) > 0 then
		rate = num(out[res .. "LeechAmountInstant"]) * hits + num(out[res .. "LeechRateOverTime"]) * math.min(1, hits * num(out[res .. "LeechDuration"]))
	end
	return rate + num(out[res .. "OnHit"]) * hits
end

local function pctDiff(newVal, baseVal)
	newVal = num(newVal)
	baseVal = num(baseVal)
	if baseVal == 0 then
		return newVal == 0 and 0 or 100
	end
	return ((newVal - baseVal) / math.abs(baseVal)) * 100
end

local function runRecalc()
	build.buildFlag = true
	runCallback("OnFrame")
	-- Run a second frame if buildFlag stayed dirty (e.g. auto-level adjustment inside EstimatePlayerProgress)
	if build.buildFlag then
		runCallback("OnFrame")
	end
	if build.EstimatePlayerProgress then
		pcall(function() build:EstimatePlayerProgress() end)
	end
end

local VITAL_KEYS = {
	"CombinedDPS", "TotalDPS", "FullDPS", "AverageDamage", "Speed", "CritChance", "CritMultiplier", "HitChance",
	"TotalEHP", "Life", "LifeUnreserved", "EnergyShield", "Mana", "ManaUnreserved",
	"ManaCost", "ManaPerSecondCost", "ManaRegenRecovery", "NetManaRegen", "ManaLeechGainRate", "LifeRegenRecovery", "LifeLeechGainRate",
	"Spirit", "SpiritUnreserved", "Armour", "Evasion", "BlockChance",
	"FireResist", "FireResistOverCap",
	"ColdResist", "ColdResistOverCap",
	"LightningResist", "LightningResistOverCap",
	"ChaosResist", "ChaosResistOverCap",
	"PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken",
	"LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"Str", "Dex", "Int", "MovementSpeedMod",
}

local lastImportedLeague = ""

local function resolveModSourceLabel(src)
	if type(src) ~= "string" or src == "" then
		return "Passive / Unique"
	end
	local itemIdStr = src:match("^Item:(%d+)")
	if itemIdStr and build and build.itemsTab and build.itemsTab.items then
		local it = build.itemsTab.items[tonumber(itemIdStr)]
		if it then
			local label = stripColorCodes(it.name or it.title or it.baseName or "")
			if label ~= "" then return label end
		end
	end
	return stripColorCodes(src)
end

-- PoB 2 does not give the maximum itself, only the resistance and how much is missing up to the maximum
local function resistMax(out, elem)
	if not out[elem .. "Resist"] then return 75 end
	return num(out[elem .. "Resist"]) + num(out["Missing" .. elem .. "Resist"])
end

local function extractResistState(out)
	out = out or {}
	local modDB = build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.modDB
	local defs = {
		{ key = "fire", elem = "Fire" },
		{ key = "cold", elem = "Cold" },
		{ key = "lightning", elem = "Lightning" },
		{ key = "chaos", elem = "Chaos" },
	}
	local result = {}
	for _, d in ipairs(defs) do
		local elem = d.elem
		local val = num(out[elem .. "Resist"])
		local maxVal = resistMax(out, elem)
		local overCap = num(out[elem .. "ResistOverCap"])
		local overrideVal = nil
		local lockSource = nil
		if modDB and modDB.Override then
			local okOv, ov = pcall(function() return modDB:Override(nil, elem .. "Resist") end)
			if okOv and ov ~= nil then
				overrideVal = num(ov)
				if modDB.Tabulate then
					local okTab, tab = pcall(function() return modDB:Tabulate("OVERRIDE", nil, elem .. "Resist") end)
					if okTab and type(tab) == "table" then
						for _, entry in ipairs(tab) do
							if entry and entry.mod and entry.mod.source then
								lockSource = resolveModSourceLabel(entry.mod.source)
								if lockSource ~= "" then break end
							end
						end
					end
				end
				if not lockSource or lockSource == "" then
					lockSource = "Equipped Unique / Keystone"
				end
			end
		end
		local ignored = false
		if modDB and modDB.Flag then
			local okIg, ig = pcall(function() return modDB:Flag(nil, "SelfIgnore" .. elem .. "Resistance") end)
			ignored = (okIg and ig == true) or false
		end
		local armourAppliesPct = 0
		if modDB and modDB.Sum then
			local okAr, ar = pcall(function() return modDB:Sum("BASE", nil, "ArmourAppliesTo" .. elem .. "DamageTaken") end)
			if okAr then armourAppliesPct = num(ar) end
		end
		result[d.key] = {
			value = val,
			max = maxVal,
			overCap = overCap,
			locked = (overrideVal ~= nil),
			lockedValue = overrideVal,
			lockSource = lockSource or "",
			ignored = ignored,
			armourAppliesPct = armourAppliesPct,
		}
	end
	return result
end

-- Accurate PoE 2 socket & rune counter (B16): reads item.itemSocketCount and item.runes ("None" = empty),
-- falling back to non-"Bonded:" runeModLines clamped to socket count.
local function countItemSocketsAndRunes(it)
	if not it then return 0, 0 end
	local sockCount = num(it.itemSocketCount)
	if sockCount <= 0 and type(it.sockets) == "table" then
		sockCount = #it.sockets
	end
	local usedRunes = 0
	if type(it.runes) == "table" and #it.runes > 0 then
		for _, r in ipairs(it.runes) do
			if type(r) == "string" then
				local trimmed = r:match("^%s*(.-)%s*$") or ""
				if trimmed ~= "" and trimmed:lower() ~= "none" then
					usedRunes = usedRunes + 1
				end
			end
		end
	elseif type(it.runeModLines) == "table" and #it.runeModLines > 0 then
		for _, ml in ipairs(it.runeModLines) do
			local ln = ml and tostring(ml.line or "") or ""
			if ln ~= "" and not ln:find("^Bonded:") then
				usedRunes = usedRunes + 1
			end
		end
	end
	if sockCount > 0 and usedRunes > sockCount then
		usedRunes = sockCount
	end
	return sockCount, usedRunes
end

-- Evaluates supported ranking stats for tree, unique, anoint, and trade rankings (F01).
-- Returns nil for unknown stat keys so callers error explicitly instead of silently falling back (B20).
-- More heat maps, by the name PoB 2 gives the number
local HEAT_STATS = { Speed = true, CritChance = true, AreaOfEffectMod = true, ManaRegenRecovery = true, LifeRegenRecovery = true, EffectiveMovementSpeedMod = true }
-- PoB 2 has no number for how fast these build up, so their heat maps go by the text of the passive
local HEAT_WORDS = { Rage = "%f[%a]Rage%f[%A]", Glory = "%f[%a]Glory%f[%A]" }

local function evalStatValue(out, statKey)
	if not out then return 0 end
	if statKey == "CombinedDPS" or statKey == "dps" then
		return dpsOf(out)
	elseif HEAT_STATS[statKey] then
		local src = (statKey == "Speed" or statKey == "CritChance" or statKey == "AreaOfEffectMod") and hitter(out) or out
		return num(src[statKey] or (src.MainHand or {})[statKey])
	elseif statKey == "TotalDPS" then
		return num(out.TotalDPS)
	elseif statKey == "TotalEHP" or statKey == "ehp" then
		return num(out.TotalEHP)
	elseif statKey == "Life" then
		return num(out.Life)
	elseif statKey == "EnergyShield" then
		return num(out.EnergyShield)
	elseif statKey == "PhysicalMaximumHitTaken" or statKey == "physHit" then
		return num(out.PhysicalMaximumHitTaken)
	elseif statKey == "FireMaximumHitTaken" or statKey == "fireHit" then
		return num(out.FireMaximumHitTaken)
	elseif statKey == "ColdMaximumHitTaken" or statKey == "coldHit" then
		return num(out.ColdMaximumHitTaken)
	elseif statKey == "LightningMaximumHitTaken" or statKey == "lightningHit" then
		return num(out.LightningMaximumHitTaken)
	elseif statKey == "ChaosMaximumHitTaken" or statKey == "chaosHit" then
		return num(out.ChaosMaximumHitTaken)
	elseif statKey == "LowestMaxHit" or statKey == "weakestHit" then
		local vals = {
			num(out.PhysicalMaximumHitTaken),
			num(out.FireMaximumHitTaken),
			num(out.ColdMaximumHitTaken),
			num(out.LightningMaximumHitTaken),
			num(out.ChaosMaximumHitTaken),
		}
		local best = nil
		for _, v in ipairs(vals) do
			if v > 0 and (best == nil or v < best) then
				best = v
			end
		end
		return best or 0
	end
	return nil
end

local function extractCoachHints(out, resistState)
	local hints = {}
	if not build or not build.itemsTab then return hints end
	local runeMap = {
		{ key = "fire", label = "Fire", runeName = "Desert Rune", fallbackBonus = 14 },
		{ key = "cold", label = "Cold", runeName = "Glacial Rune", fallbackBonus = 14 },
		{ key = "lightning", label = "Lightning", runeName = "Storm Rune", fallbackBonus = 14 },
	}
	local armourCheckSlots = { "Boots", "Gloves", "Helmet", "Body Armour" }
	local emptyRuneSlots = {}
	for _, slotName in ipairs(armourCheckSlots) do
		local sc = build.itemsTab.slots and build.itemsTab.slots[slotName]
		local iid = sc and num(sc.selItemId) or 0
		local it = iid > 0 and build.itemsTab.items[iid] or nil
		if it then
			local sockCount, usedRunes = countItemSocketsAndRunes(it)
			if sockCount > usedRunes then
				emptyRuneSlots[#emptyRuneSlots + 1] = {
					slotName = slotName,
					itemName = stripColorCodes(it.name or it.baseName or slotName),
					emptyCount = sockCount - usedRunes,
				}
			end
		end
	end
	if #emptyRuneSlots > 0 then
		for _, rm in ipairs(runeMap) do
			local rs = resistState and resistState[rm.key]
			if rs and not rs.locked and not rs.ignored and rs.value < rs.max then
				local gap = math.ceil(rs.max - rs.value)
				local bonus = rm.fallbackBonus
				local rDef = data and data.itemMods and data.itemMods.Runes and data.itemMods.Runes[rm.runeName]
				if rDef and rDef.armour and type(rDef.armour[1]) == "string" then
					local parsed = tonumber(rDef.armour[1]:match("(%d+)%%"))
					if parsed and parsed > 0 then bonus = parsed end
				end
				local target = emptyRuneSlots[1]
				local projected = math.min(rs.max, math.floor(rs.value + bonus + 0.5))
				hints[#hints + 1] = {
					id = "rune_" .. rm.key .. "_" .. target.slotName:gsub("%s+", "_"):lower(),
					kind = "rune",
					severity = "caution",
					title = string.format("Cap %s Res via Empty %s Socket", rm.label, target.slotName),
					detail = string.format(
						"%s Resistance is %d%% (%d%% short of %d%%). Your %s (%s) has %d empty Rune socket%s — slotting a %s (+%d%% %s Res) brings it to %d%%.",
						rm.label, math.floor(rs.value + 0.5), gap, math.floor(rs.max + 0.5),
						target.slotName, target.itemName, target.emptyCount,
						target.emptyCount == 1 and "" or "s",
						rm.runeName, bonus, rm.label, projected
					),
					slotName = target.slotName,
					runeName = rm.runeName,
					actionLabel = "Open Crafter",
				}
			end
		end
	end

	-- Synergy hint for The Leviathan (Lightning Resist locked at 0% + Leviathan Scales)
	local lrs = resistState and resistState.lightning
	local levCtrl = build.configTab and build.configTab.varControls and build.configTab.varControls["multiplierLeviathanScale"]
	local levShown = false
	if levCtrl and type(levCtrl.shown) == "function" then
		local okS, resS = pcall(levCtrl.shown)
		levShown = (okS and resS == true) or false
	end
	local rawLev = build.configTab and build.configTab.input and build.configTab.input.multiplierLeviathanScale
	local levVal = (rawLev ~= nil) and num(rawLev) or (lrs and lrs.armourAppliesPct > 0 and 10 or 0)
	local isLeviathan = (lrs and lrs.locked and lrs.lockSource:lower():find("leviathan", 1, true) ~= nil) or levShown
	if isLeviathan and levVal == 0 and (not lrs or lrs.armourAppliesPct == 0) then
		hints[#hints + 1] = {
			id = "leviathan_scales",
			kind = "config",
			severity = "info",
			title = "Model Leviathan Scales Armour Mitigation",
			detail = "Lightning Resistance is intentionally locked at 0% by The Leviathan. Each Leviathan Scale (up to 10) grants 4% more Armour and +25% of Armour applying to Lightning hits. Set 10 stacks to model full combat mitigation.",
			var = "multiplierLeviathanScale",
			value = 10,
			actionLabel = "Set Leviathan Scales (10x)",
		}
	end
	return hints
end

local function getWeaponSetCount()
	if build and build.itemsTab and build.itemsTab.GetWeaponSetCount then
		local ok, cnt = pcall(function() return build.itemsTab:GetWeaponSetCount() end)
		if ok and type(cnt) == "number" and cnt >= 3 then
			return 3
		end
	end
	if build and build.spec and build.spec.allocNodes then
		for _, nd in pairs(build.spec.allocNodes) do
			if type(nd) == "table" and num(nd.allocMode) == 3 then
				return 3
			end
		end
	end
	return 2
end

local function extractVitals(out)
	out = out or {}
	local v = {}
	for _, k in ipairs(VITAL_KEYS) do
		v[k] = num(out[k])
	end
	for _, r in ipairs({ "Mana", "Life" }) do v[r .. "LeechGainRate"] = gainOf(out, r) end
	local src = hitter(out)
	for _, k in ipairs({ "TotalDPS", "AverageDamage", "Speed", "CritChance", "CritMultiplier", "HitChance" }) do v[k] = num(src[k]) end
	-- The same numbers PoB 2 shows under these names
	v.Deflection, v.DeflectChance = num(out.DeflectionRating), num(out.DeflectChance)
	v.BlockChance = num(out.EffectiveBlockChance or out.BlockChance)
	v.MovementSpeedMod = num(out.EffectiveMovementSpeedMod or out.MovementSpeedMod)
	-- PoB 2 gives no limit for the Chaos hit then, which would show as 0
	v.ChaosImmune = out.ChaosInoculation and 1 or 0
	-- PoB 2 gives some skills a hit rate of their own, and then speed may count for nothing
	v.HitRate = num(src.HitSpeed)
	v.MinionDPS = minionDps(out)
	if v.MinionDPS > 0 or out.LifeLeechGainPerHit then v.CombinedDPS = dpsOf(out) end
	for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do v[e .. "ResistMax"] = resistMax(out, e) end
	return v
end

-- Interpolate PoB/PoE mod numeric ranges like "(10-20)% increased" or "+(50-70) to Life"
local function interpolateModRanges(line, rollPct)
	if type(line) ~= "string" then return "" end
	local clean = line:gsub("{[^}]*}", "")
	clean = stripColorCodes(clean)
	local frac = math.max(0, math.min(1, (tonumber(rollPct) or 50) / 100))
	clean = clean:gsub("%((%-?%d+%.?%d*)%-(%-?%d+%.?%d*)%)", function(lo, hi)
		local a, b = tonumber(lo) or 0, tonumber(hi) or 0
		local val = a + (b - a) * frac
		if lo:find("%.") or hi:find("%.") then
			return string.format("%.1f", val)
		end
		return tostring(math.floor(val + 0.5))
	end)
	return clean
end

local function b64urlEncode(data)
	local okB, b64 = pcall(require, "base64")
	if okB and b64 and b64.encode then
		return (b64.encode(data):gsub("%+", "-"):gsub("/", "_"):gsub("=+$", ""))
	end
	local chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	local out = {}
	local i = 1
	while i <= #data do
		local a = data:byte(i) or 0
		local b = data:byte(i + 1)
		local c = data:byte(i + 2)
		local n = a * 65536 + (b or 0) * 256 + (c or 0)
		local c1 = math.floor(n / 262144) % 64 + 1
		local c2 = math.floor(n / 4096) % 64 + 1
		local c3 = math.floor(n / 64) % 64 + 1
		local c4 = n % 64 + 1
		out[#out + 1] = chars:sub(c1, c1) .. chars:sub(c2, c2)
			.. (b and chars:sub(c3, c3) or "")
			.. (c and chars:sub(c4, c4) or "")
		i = i + 3
	end
	return table.concat(out)
end

local function extractDeltas(newOut, baseOut)
	local nv = extractVitals(newOut)
	local bv = extractVitals(baseOut)
	local baseDps = bv.CombinedDPS > 0 and bv.CombinedDPS or bv.TotalDPS
	local newDps = nv.CombinedDPS > 0 and nv.CombinedDPS or nv.TotalDPS
	return {
		dpsDiff = newDps - baseDps,
		dpsPct = pctDiff(newDps, baseDps),
		ehpDiff = nv.TotalEHP - bv.TotalEHP,
		ehpPct = pctDiff(nv.TotalEHP, bv.TotalEHP),
		lifeDiff = nv.Life - bv.Life,
		esDiff = nv.EnergyShield - bv.EnergyShield,
		manaDiff = nv.Mana - bv.Mana,
		spiritDiff = nv.Spirit - bv.Spirit,
		spiritUnreservedDiff = nv.SpiritUnreserved - bv.SpiritUnreserved,
		armourDiff = nv.Armour - bv.Armour,
		evasionDiff = nv.Evasion - bv.Evasion,
		strDiff = nv.Str - bv.Str,
		dexDiff = nv.Dex - bv.Dex,
		intDiff = nv.Int - bv.Int,
		resDiffs = {
			fire = nv.FireResist - bv.FireResist,
			cold = nv.ColdResist - bv.ColdResist,
			lightning = nv.LightningResist - bv.LightningResist,
			chaos = nv.ChaosResist - bv.ChaosResist,
		},
		maxHitDiffs = {
			physical = nv.PhysicalMaximumHitTaken - bv.PhysicalMaximumHitTaken,
			fire = nv.FireMaximumHitTaken - bv.FireMaximumHitTaken,
			cold = nv.ColdMaximumHitTaken - bv.ColdMaximumHitTaken,
			lightning = nv.LightningMaximumHitTaken - bv.LightningMaximumHitTaken,
			chaos = nv.ChaosMaximumHitTaken - bv.ChaosMaximumHitTaken,
		},
	}
end

local function itemSummary(item)
	if not item then return nil end
	local mods = {}
	local enchantMods = {}
	local runeMods = {}
	local implicitMods = {}
	local explicitMods = {}
	local activeVar = item.variant
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		local list = item[listName]
		if type(list) == "table" then
			for _, m in ipairs(list) do
				local varOk = true
				if m and type(m.variantList) == "table" and activeVar then
					varOk = (m.variantList[activeVar] == true)
				end
				if m and m.line and varOk then
					local clean = stripColorCodes(m.line)
					mods[#mods + 1] = clean
					if listName == "explicitModLines" then
						explicitMods[#explicitMods + 1] = clean
					elseif listName == "enchantModLines" then
						enchantMods[#enchantMods + 1] = clean
						implicitMods[#implicitMods + 1] = clean
					elseif listName == "runeModLines" then
						runeMods[#runeMods + 1] = clean
						implicitMods[#implicitMods + 1] = clean
					else
						implicitMods[#implicitMods + 1] = clean
					end
				end
			end
		end
	end
	local variants = {}
	if type(item.variantList) == "table" then
		for vi, vname in ipairs(item.variantList) do
			variants[vi] = stripColorCodes(tostring(vname))
		end
	end
	local sockCount, usedRunes = countItemSocketsAndRunes(item)
	local wsCount = getWeaponSetCount()
	local validSlots = {}
	local primary = ""
	local okP, p = pcall(function() return item:GetPrimarySlot() end)
	if okP and p then primary = p end
	if primary == "Ring 1" or primary == "Ring 2" or primary == "Ring" then
		validSlots = { "Ring 1", "Ring 2" }
	elseif primary == "Weapon 1" then
		local isOneHand = (item.base and item.base.weapon and item.base.type and data.weaponTypeInfo[item.base.type] and data.weaponTypeInfo[item.base.type].oneHand == true)
			or (item.base and item.base.type == "Sceptre")
		if isOneHand then
			validSlots = { "Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap" }
			if wsCount >= 3 then
				validSlots[#validSlots + 1] = "Weapon 1 Set 3"
				validSlots[#validSlots + 1] = "Weapon 2 Set 3"
			end
		else
			validSlots = { "Weapon 1", "Weapon 1 Swap" }
			if wsCount >= 3 then
				validSlots[#validSlots + 1] = "Weapon 1 Set 3"
			end
		end
	elseif primary == "Weapon 2" then
		validSlots = { "Weapon 2", "Weapon 2 Swap" }
		if wsCount >= 3 then
			validSlots[#validSlots + 1] = "Weapon 2 Set 3"
		end
	elseif primary == "Flask 1" or primary == "Flask" then
		validSlots = { "Flask 1", "Flask 2" }
	elseif primary == "Charm 1" or primary == "Charm" then
		validSlots = { "Charm 1", "Charm 2", "Charm 3" }
	elseif primary ~= "" then
		validSlots = { primary }
	end

	local reqs = {
		level = num(item.requirements and item.requirements.level),
		str = num(item.requirements and item.requirements.str),
		dex = num(item.requirements and item.requirements.dex),
		int = num(item.requirements and item.requirements.int),
	}
	local armourData = nil
	if type(item.armourData) == "table" then
		local ar = num(item.armourData.Armour)
		local ev = num(item.armourData.Evasion)
		local es = num(item.armourData.EnergyShield)
		local blk = num(item.armourData.BlockChance)
		if ar > 0 or ev > 0 or es > 0 or blk > 0 then
			armourData = { armour = ar, evasion = ev, es = es, block = blk }
		end
	end
	local weaponData = nil
	if type(item.weaponData) == "table" and type(item.weaponData[1]) == "table" then
		local wd = item.weaponData[1]
		local tdps = num(wd.TotalDPS)
		if tdps > 0 then
			weaponData = {
				totalDPS = tdps,
				physDPS = num(wd.PhysicalDPS),
				elemDPS = num(wd.ElementalDPS),
				aps = num(wd.AttackRate),
				crit = num(wd.CritChance),
			}
		end
	end

	return {
		id = item.id,
		name = stripColorCodes(item.name or item.title or item.baseName or "Item"),
		title = stripColorCodes(item.title or ""),
		baseName = stripColorCodes(item.baseName or (item.base and item.base.name) or ""),
		rarity = item.rarity or "NORMAL",
		type = (item.base and item.base.type) or item.type or "",
		raw = item.raw or (item.BuildRaw and item:BuildRaw()) or "",
		mods = mods,
		enchantMods = enchantMods,
		runeMods = runeMods,
		implicitMods = implicitMods,
		explicitMods = explicitMods,
		variants = variants,
		selectedVariant = num(activeVar),
		quality = num(item.quality),
		sockets = sockCount,
		usedRunes = usedRunes,
		corrupted = (item.corrupted == true),
		requirements = reqs,
		armourData = armourData,
		weaponData = weaponData,
		resolvedSlot = primary,
		validSlots = validSlots,
	}
end

local CORE_GEAR_SLOTS = {
	"Weapon 1", "Weapon 2", "Helmet", "Body Armour",
	"Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt",
}

local function getDisplaySlots(wsCount)
	local slots = {
		"Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap",
	}
	local hasSet3Item = false
	if build and build.itemsTab and build.itemsTab.slots then
		local s3a = build.itemsTab.slots["Weapon 1 Set 3"]
		local s3b = build.itemsTab.slots["Weapon 2 Set 3"]
		hasSet3Item = (s3a and num(s3a.selItemId) > 0) or (s3b and num(s3b.selItemId) > 0)
	end
	if (wsCount or 2) >= 3 or hasSet3Item then
		slots[#slots + 1] = "Weapon 1 Set 3"
		slots[#slots + 1] = "Weapon 2 Set 3"
	end
	local rest = {
		"Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt",
		"Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3",
	}
	for _, r in ipairs(rest) do slots[#slots + 1] = r end
	return slots
end

local function activeSlotKey(slotName, weaponSet)
	if slotName == "Weapon 1" or slotName == "Weapon 2" then
		if weaponSet == 2 then
			return slotName .. " Swap"
		elseif weaponSet == 3 then
			return slotName .. " Set 3"
		end
	end
	return slotName
end

-- Mirrors ItemsTab.lua:2880-2905 off-hand eligibility rules for Two-Handed weapons
local function checkOffhandOccupiedBy2H(offSlotName)
	local mainSlotName = nil
	if offSlotName == "Weapon 2" then mainSlotName = "Weapon 1"
	elseif offSlotName == "Weapon 2 Swap" then mainSlotName = "Weapon 1 Swap"
	elseif offSlotName == "Weapon 2 Set 3" then mainSlotName = "Weapon 1 Set 3"
	end
	if not mainSlotName or not build or not build.itemsTab or not build.itemsTab.slots then
		return false, ""
	end
	local mainCtrl = build.itemsTab.slots[mainSlotName]
	local mainId = mainCtrl and num(mainCtrl.selItemId) or 0
	local mainItem = mainId > 0 and build.itemsTab.items[mainId] or nil
	if not mainItem or not mainItem.base then
		return false, ""
	end
	local wBase = mainItem.base
	local wType = wBase.type or ""
	local wInfo = data and data.weaponTypeInfo and data.weaponTypeInfo[wType]
	local isTwoHand = (wInfo and wInfo.oneHand == false) or (wBase.tags and wBase.tags.twohand == true)
	if not isTwoHand then
		return false, ""
	end
	local modDB = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.modDB
	-- Bows always allow a Quiver in Weapon 2
	if wType == "Bow" then
		return false, ""
	end
	if wType == "Talisman" and modDB and modDB:Flag(nil, "LordOfTheWilds") then
		return false, ""
	end
	if wType == "Staff" and modDB and modDB:Flag(nil, "InstrumentsOfPower") then
		return false, ""
	end
	if modDB and modDB:Flag(nil, "GiantsBlood") and wBase.tags and (wBase.tags.axe or wBase.tags.mace or wBase.tags.sword) then
		return false, ""
	end
	return true, stripColorCodes(mainItem.name or mainItem.baseName or wType)
end

local function computeWeakestSlots()
	local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
	local okCalc, calcFunc, baseOut = pcall(function()
		return build.calcsTab:GetMiscCalculator()
	end)
	if not okCalc or not calcFunc then
		return {}
	end
	baseOut = baseOut or build.calcsTab.mainOutput or {}
	local baseDps = evalStatValue(baseOut, "CombinedDPS")
	local baseEhp = num(baseOut.TotalEHP)
	local baseManaLeech = gainOf(baseOut, "Mana")
	local baseManaRegen = num(baseOut.ManaRegenRecovery)
	local baseManaCost = num(baseOut.ManaPerSecondCost)
	local baseLifeLeech = gainOf(baseOut, "Life")
	local baseSpiritUnres = num(baseOut.SpiritUnreserved)
	local baseResist = extractResistState(baseOut)
	local baseMove = num(baseOut.MovementSpeedMod) * 100
	local rows = {}
	for _, baseSlot in ipairs(CORE_GEAR_SLOTS) do
		local slotKey = activeSlotKey(baseSlot, weaponSet)
		local slotCtrl = build.itemsTab.slots[slotKey]
		local itemId = slotCtrl and slotCtrl.selItemId or 0
		local item = itemId > 0 and build.itemsTab.items[itemId] or nil
		if not item then
			local occ2H = (baseSlot == "Weapon 2") and checkOffhandOccupiedBy2H(slotKey) or false
			if not occ2H then
				rows[#rows + 1] = {
					slotName = slotKey,
					itemName = "(Empty)",
					rarity = "EMPTY",
					empty = true,
					dpsContributionPct = 0,
					ehpContributionPct = 0,
					sustainWarnings = {},
					score = -100,
				}
			end
		else
			local okRun, outWithout = pcall(calcFunc, { repSlotName = slotKey, repItem = nil })
			local dpsLossPct = 0
			local ehpLossPct = 0
			local sustainWarnings = {}
			if okRun and outWithout then
				local woDps = evalStatValue(outWithout, "CombinedDPS")
				local woEhp = num(outWithout.TotalEHP)
				if baseDps > 0 then
					dpsLossPct = math.max(0, ((baseDps - woDps) / baseDps) * 100)
				end
				if baseEhp > 0 then
					ehpLossPct = math.max(0, ((baseEhp - woEhp) / baseEhp) * 100)
				end
				local woManaLeech = gainOf(outWithout, "Mana")
				local woManaRegen = num(outWithout.ManaRegenRecovery)
				if baseManaLeech >= 1.0 and woManaLeech <= 0.1 then
					sustainWarnings[#sustainWarnings + 1] = string.format("Supplies all your Mana Leech (%.1f/s)", baseManaLeech)
				elseif baseManaCost > 0 and (baseManaRegen + baseManaLeech) >= baseManaCost * 0.8 and (woManaRegen + woManaLeech) < baseManaCost * 0.6 then
					sustainWarnings[#sustainWarnings + 1] = string.format("Keeps mana sustain viable (%.1f/s -> %.1f/s)", baseManaRegen + baseManaLeech, woManaRegen + woManaLeech)
				end
				local woLifeLeech = gainOf(outWithout, "Life")
				if baseLifeLeech >= 1.0 and woLifeLeech <= 0.1 then
					sustainWarnings[#sustainWarnings + 1] = string.format("Supplies all your Life Leech (%.1f/s)", baseLifeLeech)
				end
				local woSpirit = num(outWithout.SpiritUnreserved)
				if baseSpiritUnres >= 0 and woSpirit < 0 then
					sustainWarnings[#sustainWarnings + 1] = string.format("Keeps Spirit positive (%d -> %d)", math.floor(baseSpiritUnres), math.floor(woSpirit))
				end
				local woResist = extractResistState(outWithout)
				for _, rk in ipairs({ { "fire", "Fire" }, { "cold", "Cold" }, { "lightning", "Lightning" } }) do
					local br = baseResist[rk[1]]
					local wr = woResist[rk[1]]
					if br and wr and not br.locked and not br.ignored and br.value >= br.max and wr.value < wr.max then
						sustainWarnings[#sustainWarnings + 1] = string.format("Keeps %s Res capped (%d%% -> %d%%)", rk[2], math.floor(br.value), math.floor(wr.value))
					end
				end
				if (num(baseOut.ReqStr) > num(outWithout.Str) and num(baseOut.Str) >= num(baseOut.ReqStr))
					or (num(baseOut.ReqDex) > num(outWithout.Dex) and num(baseOut.Dex) >= num(baseOut.ReqDex))
					or (num(baseOut.ReqInt) > num(outWithout.Int) and num(baseOut.Int) >= num(baseOut.ReqInt)) then
					sustainWarnings[#sustainWarnings + 1] = "Required to meet attribute requirements"
				end
				if baseSlot == "Boots" and (baseMove - num(outWithout.MovementSpeedMod) * 100) >= 10 then
					sustainWarnings[#sustainWarnings + 1] = string.format("Provides +%d%% Movement Speed", math.floor(baseMove - num(outWithout.MovementSpeedMod) * 100 + 0.5))
				end
			end
			local penalty = #sustainWarnings * 100
			rows[#rows + 1] = {
				slotName = slotKey,
				itemName = stripColorCodes(item.name or item.baseName or ""),
				rarity = item.rarity or "NORMAL",
				empty = false,
				dpsContributionPct = dpsLossPct,
				ehpContributionPct = ehpLossPct,
				sustainWarnings = sustainWarnings,
				score = dpsLossPct + ehpLossPct + penalty,
			}
		end
	end
	table.sort(rows, function(a, b)
		if a.empty ~= b.empty then return a.empty end
		return a.score < b.score
	end)
	return rows
end

local function extractTreeStatic()
	local spec = build.spec
	local tree = spec and spec.tree
	if not tree then
		return { treeVersion = "1_0", classes = {}, groups = {}, watermarks = {}, nodes = {}, edges = {} }
	end
	local scaleImage = num(tree.scaleImage)
	if scaleImage == 0 then scaleImage = 1 end
	local orbitRadii = tree.orbitRadii or {}

	-- Classes & Ascendancies (including painted center/outer wheel portrait coordinates)
	local classes = {}
	for cid, cls in pairs(tree.classes or {}) do
		if type(cid) == "number" and type(cls) == "table" then
			local ascs = { { id = 0, name = "None" } }
			for aid, acls in pairs(cls.classes or {}) do
				if type(aid) == "number" and aid > 0 and type(acls) == "table" then
					local abg = nil
					if type(acls.background) == "table" and acls.background.image then
						abg = {
							image = tostring(acls.background.image),
							x = math.floor(num(acls.background.x) * scaleImage + 0.5),
							y = math.floor(num(acls.background.y) * scaleImage + 0.5),
							width = math.floor(num(acls.background.width or 1500) * scaleImage + 0.5),
							height = math.floor(num(acls.background.height or 1500) * scaleImage + 0.5),
							replaceBy = acls.replaceBy and tostring(acls.replaceBy) or nil,
							isReplacement = (acls.replace == true),
						}
					end
					ascs[#ascs + 1] = {
						id = aid,
						name = stripColorCodes(acls.name or ("Ascendancy " .. aid)),
						bg = abg,
					}
				end
			end
			table.sort(ascs, function(a, b) return a.id < b.id end)
			local cbg = nil
			if type(cls.background) == "table" and cls.background.image then
				cbg = {
					image = tostring(cls.background.image),
					x = math.floor(num(cls.background.x) * scaleImage + 0.5),
					y = math.floor(num(cls.background.y) * scaleImage + 0.5),
					width = math.floor(num(cls.background.width or 1500) * scaleImage + 0.5),
					height = math.floor(num(cls.background.height or 1500) * scaleImage + 0.5),
					bgW = math.floor(num(cls.background.bg and cls.background.bg.width or 2000) * scaleImage + 0.5),
					bgH = math.floor(num(cls.background.bg and cls.background.bg.height or 2000) * scaleImage + 0.5),
					activeW = math.floor(num(cls.background.active and cls.background.active.width or 2000) * scaleImage + 0.5),
					activeH = math.floor(num(cls.background.active and cls.background.active.height or 2000) * scaleImage + 0.5),
				}
			end
			classes[#classes + 1] = {
				id = cid,
				name = stripColorCodes(cls.name or ("Class " .. cid)),
				startNodeId = num(cls.startNodeId),
				bg = cbg,
				ascendancies = ascs,
			}
		end
	end
	table.sort(classes, function(a, b) return a.id < b.id end)

	-- Group wheel rings
	local groups = {}
	for gid, grp in pairs(tree.groups or {}) do
		if type(grp) == "table" and not grp.isProxy and grp.x and grp.y and grp.n and #grp.n >= 2 then
			local maxR = 0
			local ascName = ""
			for _, nid in ipairs(grp.n) do
				local nd = spec.nodes[nid] or tree.nodes[nid]
				if nd then
					local o = num(nd.o)
					local rad = num(orbitRadii[o + 1]) * scaleImage
					if rad > maxR then maxR = rad end
					if nd.ascendancyName and nd.ascendancyName ~= "" then
						ascName = nd.ascendancyName
					end
				end
			end
			if maxR > 0 then
				groups[#groups + 1] = {
					id = gid,
					x = math.floor(num(grp.x) * scaleImage + 0.5),
					y = math.floor(num(grp.y) * scaleImage + 0.5),
					r = math.floor(maxR + 0.5),
					isAscendancy = (ascName ~= ""),
					ascendancyName = ascName,
				}
			end
		end
	end

	-- All nodes & OnlyImage cluster watermarks in the PoE 2 tree
	local nodes = {}
	local watermarks = {}
	local edgeSeen = {}
	local edges = {}
	local TWO_PI = math.pi * 2

	local function pushArcEdge(a, b, cx, cy, r, n1, n2)
		local ang1 = math.atan2(n1.y - cy, n1.x - cx)
		local ang2 = math.atan2(n2.y - cy, n2.x - cx)
		local diff = (ang2 - ang1) % TWO_PI
		local startA, endA
		if diff <= math.pi then
			startA = ang1
			endA = ang1 + diff
		else
			startA = ang2
			endA = ang2 + (TWO_PI - diff)
		end
		edges[#edges + 1] = {
			a, b,
			math.floor(cx + 0.5),
			math.floor(cy + 0.5),
			math.floor(r + 0.5),
			math.floor(startA * 10000 + 0.5) / 10000,
			math.floor(endA * 10000 + 0.5) / 10000,
		}
	end

	for nid, n in pairs(spec.nodes or {}) do
		if type(nid) == "number" and type(n) == "table" and n.x and n.y and not n.isProxy and not (n.group and n.group.isProxy) then
			if n.type == "OnlyImage" then
				local wmImg = tostring(n.activeEffectImage or n.icon or "")
				if wmImg ~= "" then
					watermarks[#watermarks + 1] = {
						id = n.id,
						x = math.floor(num(n.x) + 0.5),
						y = math.floor(num(n.y) + 0.5),
						group = num(n.g),
						image = wmImg,
						isAscendancy = (n.ascendancyName ~= nil and n.ascendancyName ~= ""),
						ascendancyName = n.ascendancyName or "",
					}
				end
			else
				local sdLines = {}
				if n.sd then
					for _, line in ipairs(n.sd) do
						sdLines[#sdLines + 1] = stripColorCodes(line)
					end
				end
				local opts = nil
				if n.options and type(n.options) == "table" and #n.options > 0 then
					opts = {}
					for _, opt in ipairs(n.options) do
						if type(opt) == "table" then
							local ostats = {}
							for _, sl in ipairs(opt.sd or opt.stats or {}) do
								ostats[#ostats + 1] = stripColorCodes(sl)
							end
							opts[#opts + 1] = {
								id = num(opt.effectId or opt.id),
								name = stripColorCodes(opt.name or ""),
								icon = tostring(opt.icon or ""),
								stats = ostats,
							}
						end
					end
				end
				local ovl = nil
				if type(n.overlay) == "table" and (n.overlay.alloc or n.overlay.unalloc) then
					ovl = {
						alloc = tostring(n.overlay.alloc or ""),
						path = tostring(n.overlay.path or n.overlay.alloc or ""),
						unalloc = tostring(n.overlay.unalloc or ""),
					}
				end
				nodes[#nodes + 1] = {
					id = n.id,
					name = stripColorCodes(n.dn or n.name or ""),
					type = (n.type == "Socket" or n.containJewelSocket == true) and "Socket" or (n.type or "Normal"),
					x = math.floor(num(n.x) + 0.5),
					y = math.floor(num(n.y) + 0.5),
					group = num(n.g),
					isAscendancy = (n.ascendancyName ~= nil and n.ascendancyName ~= ""),
					ascendancyName = n.ascendancyName or "",
					isAttribute = (n.isAttribute == true),
					isQuestReward = (n.isQuestReward == true),
					isMultipleChoiceVariant = (n.isMultipleChoiceVariant == true),
					isOnlyWeaponSet = (n.isOnlyWeaponSet == true),
					icon = tostring(n.icon or ""),
					effectImage = tostring(n.activeEffectImage or ""),
					overlay = ovl,
					sd = sdLines,
					options = opts,
				}

				-- Build connectors matching PoB 2 PassiveTree.lua lines 317-334
				if n.type ~= "ClassStart" and not n.classesStart and not n.isHideConnection then
					local rawConns = n.connections
					if type(rawConns) == "table" and #rawConns > 0 then
						for _, conn in ipairs(rawConns) do
							local otherId = type(conn) == "table" and conn.id or conn
							local other = otherId and spec.nodes[otherId]
							if other and other.x and other.y
								and other.type ~= "OnlyImage"
								and other.type ~= "ClassStart"
								and not other.classesStart
								and not other.isHideConnection
								and (n.ascendancyName or "") == (other.ascendancyName or "")
							then
								local a, b = nid, otherId
								if a > b then a, b = b, a end
								local ek = a .. ":" .. b
								if not edgeSeen[ek] then
									edgeSeen[ek] = true
									local cOrbit = (type(conn) == "table" and num(conn.orbit)) or 0
									if cOrbit ~= 0 and orbitRadii[math.abs(cOrbit) + 1] then
										local r = num(orbitRadii[math.abs(cOrbit) + 1]) * scaleImage
										local dx, dy = other.x - n.x, other.y - n.y
										local dist = math.sqrt(dx * dx + dy * dy)
										if dist > 0.1 and dist < r * 2 then
											local perp = math.sqrt(math.max(0, r * r - (dist * dist) / 4)) * (cOrbit > 0 and 1 or -1)
											local cx = n.x + dx / 2 + perp * (dy / dist)
											local cy = n.y + dy / 2 - perp * (dx / dist)
											pushArcEdge(a, b, cx, cy, r, n, other)
										else
											edges[#edges + 1] = { a, b }
										end
									elseif n.g and other.g and n.g == other.g and n.o and other.o and n.o == other.o and n.o > 0 and n.group and orbitRadii[n.o + 1] then
										local r = num(orbitRadii[n.o + 1]) * scaleImage
										local cx = num(n.group.x) * scaleImage
										local cy = num(n.group.y) * scaleImage
										pushArcEdge(a, b, cx, cy, r, n, other)
									else
										edges[#edges + 1] = { a, b }
									end
								end
							end
						end
					end
				end
			end
		end
	end

	return {
		treeVersion = tostring(spec.treeVersion or "1_0"),
		minX = math.floor(num(tree.min_x) * scaleImage),
		maxX = math.floor(num(tree.max_x) * scaleImage),
		minY = math.floor(num(tree.min_y) * scaleImage),
		maxY = math.floor(num(tree.max_y) * scaleImage),
		classes = classes,
		groups = groups,
		watermarks = watermarks,
		nodes = nodes,
		edges = edges,
	}
end

local function extractTree()
	local spec = build.spec
	local allocNodes = {}
	local overrides = {}
	local frontier = {}
	local frontierSeen = {}
	local questNodes = {}
	local jewels = {}
	local ws1, ws2, ws3 = 0, 0, 0

	for nid, node in pairs(spec.allocNodes or {}) do
		if type(nid) == "number" and node then
			local am = num(node.allocMode)
			if am == 1 then
				ws1 = ws1 + 1
			elseif am == 2 then
				ws2 = ws2 + 1
			elseif am == 3 then
				ws3 = ws3 + 1
			end
			allocNodes[#allocNodes + 1] = {
				id = nid,
				allocMode = am,
				dependCount = (node.depends and #node.depends) or 0,
			}
			for _, ln in ipairs(node.linked or {}) do
				if ln.id and not ln.alloc and not frontierSeen[ln.id] then
					frontierSeen[ln.id] = true
					frontier[#frontier + 1] = {
						id = ln.id,
						name = stripColorCodes(ln.dn or ln.name or ""),
						type = ln.type or "Normal",
						isAscendancy = (ln.ascendancyName ~= nil and ln.ascendancyName ~= ""),
						pathLen = (ln.path and #ln.path) or 1,
					}
				end
			end
		end
	end

	for nid, ov in pairs(spec.hashOverrides or {}) do
		if type(nid) == "number" and type(ov) == "table" then
			local osd = {}
			for _, line in ipairs(ov.sd or {}) do
				osd[#osd + 1] = stripColorCodes(line)
			end
			overrides[tostring(nid)] = {
				name = stripColorCodes(ov.dn or ov.name or ""),
				icon = tostring(ov.icon or ""),
				sd = osd,
				effectId = num(ov.variantEffectId or ov.id),
			}
		end
	end

	local hiddenNodes = {}
	for nid, n in pairs(spec.nodes or {}) do
		if type(nid) == "number" and type(n) == "table" then
			-- Mirror PassiveTreeView.lua:887-894 & 1028-1030 visibility checks
			local isHidden = false
			if n.variantRequirement and spec.IsNodeVariantVisible then
				local okVis, vis = pcall(function() return spec:IsNodeVariantVisible(n) end)
				if okVis and not vis then
					isHidden = true
				end
			end
			if not isHidden and n.unlockConstraint and type(n.unlockConstraint.nodes) == "table" then
				for _, reqId in ipairs(n.unlockConstraint.nodes) do
					if reqId and not (spec.nodes[reqId] and spec.nodes[reqId].alloc) then
						isHidden = true
						break
					end
				end
			end
			if isHidden then
				hiddenNodes[#hiddenNodes + 1] = nid
			end

			if n.isQuestReward and n.options and #n.options > 0 then
				local opts = {}
				for _, opt in ipairs(n.options) do
					local ostats = {}
					for _, sl in ipairs(opt.sd or opt.stats or {}) do
						ostats[#ostats + 1] = stripColorCodes(sl)
					end
					opts[#opts + 1] = {
						id = num(opt.effectId or opt.id),
						name = stripColorCodes(opt.name or ""),
						stats = ostats,
					}
				end
				local sel = spec.hashOverrides and spec.hashOverrides[nid]
				questNodes[#questNodes + 1] = {
					id = nid,
					name = stripColorCodes(n.dn or n.name or "Quest Reward"),
					alloc = n.alloc == true,
					selectedEffectId = sel and num(sel.variantEffectId or sel.id) or 0,
					options = opts,
				}
			elseif (n.type == "Socket" or n.containJewelSocket == true) and n.alloc then
				local itemId = spec.jewels and spec.jewels[nid] or 0
				local item = itemId > 0 and build.itemsTab.items[itemId] or nil
				local radius = 0
				if item and item.jewelRadiusIndex and data.jewelRadius and data.jewelRadius[item.jewelRadiusIndex] then
					radius = num(data.jewelRadius[item.jewelRadiusIndex].outer)
				end
				local jSum = item and itemSummary(item) or nil
				jewels[#jewels + 1] = {
					nodeId = nid,
					slotName = "Jewel " .. tostring(nid),
					itemId = num(itemId),
					itemName = item and stripColorCodes(item.name or item.baseName or "") or "",
					baseName = item and tostring(item.baseName or "") or "",
					title = item and stripColorCodes(item.title or "") or "",
					rarity = item and (item.rarity or "NORMAL") or "EMPTY",
					mods = jSum and jSum.mods or {},
					radius = radius,
				}
			end
		end
	end
	table.sort(questNodes, function(a, b) return a.name < b.name end)

	local curVer = tostring(spec.treeVersion or "1_0")
	local latVer = tostring(latestTreeVersion or "1_0")
	local curDisp = (treeVersions and treeVersions[curVer] and treeVersions[curVer].display) or curVer
	local latDisp = (treeVersions and treeVersions[latVer] and treeVersions[latVer].display) or latVer

	return {
		treeVersion = curVer,
		latestTreeVersion = latVer,
		treeVersionDisplay = tostring(curDisp),
		latestTreeVersionDisplay = tostring(latDisp),
		isOutdatedTree = (curVer ~= latVer),
		classId = num(spec.curClassId),
		ascendClassId = num(spec.curAscendClassId),
		allocMode = num(spec.allocMode),
		weaponSet1Used = ws1,
		weaponSet2Used = ws2,
		weaponSet3Used = ws3,
		weaponSetMax = num(build.maxWeaponSets or 24),
		allocNodes = allocNodes,
		hiddenNodes = hiddenNodes,
		frontier = frontier,
		overrides = overrides,
		questNodes = questNodes,
		jewels = jewels,
	}
end

local function getLoadoutNames()
	pcall(function() build:SyncLoadouts(true) end)
	local names = {}
	local rawList = build.controls and build.controls.buildLoadouts and build.controls.buildLoadouts.list or {}
	for _, entry in ipairs(rawList) do
		if type(entry) == "string" and entry ~= "No Loadouts" and not entry:find("^%^7%^7") then
			names[#names + 1] = entry
		end
	end
	return names
end

-- The level a leveling stage was made for (nil for other stages)
local function stageLevelOf(configSetId)
	local set = configSetId and build.configTab.configSets[configSetId]
	return set and tonumber(set.input.pathtuneStageLevel) or nil
end

local passiveOrderByStage
local function extractSets()
	local rawNames = getLoadoutNames()
	local loadouts = {}
	local activeIdx = (type(build.activeLoadout) == "number" and build.activeLoadout) or 0
	for idx, rawName in ipairs(rawNames) do
		local okLo, lo = pcall(function() return build:GetLoadoutByName(rawName) end)
		lo = (okLo and type(lo) == "table") and lo or {}
		loadouts[#loadouts + 1] = {
			name = stripColorCodes(rawName),
			specId = num(lo.specId),
			itemSetId = num(lo.itemSetId),
			skillSetId = num(lo.skillSetId),
			configSetId = num(lo.configSetId),
			active = (idx == activeIdx),
			level = stageLevelOf(lo.configSetId),
		}
	end
	local treeSpecs = {}
	for i, sp in ipairs(build.treeTab.specList or {}) do
		treeSpecs[#treeSpecs + 1] = {
			index = i,
			title = stripColorCodes(sp.title or "Default"),
			active = (i == build.treeTab.activeSpec),
		}
	end
	local skillSets = {}
	for _, sid in ipairs(build.skillsTab.skillSetOrderList or {}) do
		local ss = build.skillsTab.skillSets[sid]
		if ss then
			skillSets[#skillSets + 1] = {
				id = sid,
				title = stripColorCodes(ss.title or "Default"),
				active = (sid == build.skillsTab.activeSkillSetId),
			}
		end
	end
	local itemSets = {}
	for _, iid in ipairs(build.itemsTab.itemSetOrderList or {}) do
		local iset = build.itemsTab.itemSets[iid]
		if iset then
			itemSets[#itemSets + 1] = {
				id = iid,
				title = stripColorCodes(iset.title or "Default"),
				active = (iid == build.itemsTab.activeItemSetId),
			}
		end
	end
	local configSets = {}
	for _, cid in ipairs(build.configTab.configSetOrderList or {}) do
		local cset = build.configTab.configSets[cid]
		if cset then
			configSets[#configSets + 1] = {
				id = cid,
				title = stripColorCodes(cset.title or "Default"),
				active = (cid == build.configTab.activeConfigSetId),
			}
		end
	end
	return {
		loadouts = loadouts,
		treeSpecs = treeSpecs,
		skillSets = skillSets,
		itemSets = itemSets,
		configSets = configSets,
		passiveOrder = passiveOrderByStage(),
	}
end

local function resolveGroupWeaponSetNum(g, wsCount)
	if build.skillsTab and build.skillsTab.IsSocketGroupInAllWeaponSets then
		local okAll, isAll = pcall(function() return build.skillsTab:IsSocketGroupInAllWeaponSets(g) end)
		if okAll and isAll then
			return 0
		end
	end
	local s1 = (g.set1 ~= false)
	local s2 = (g.set2 ~= false)
	local s3 = (wsCount >= 3) and (g.set3 ~= false) or false
	if s1 and not s2 and not s3 then return 1 end
	if s2 and not s1 and not s3 then return 2 end
	if s3 and not s1 and not s2 then return 3 end
	if g.weaponSet == 1 or g.weaponSet == 2 or g.weaponSet == 3 then
		return num(g.weaponSet)
	end
	if build.skillsTab and build.skillsTab.GetSocketGroupWeaponSet then
		local okWs, ws = pcall(function() return build.skillsTab:GetSocketGroupWeaponSet(g) end)
		if okWs and type(ws) == "number" then return ws end
	end
	return 0
end

local Upgrade = {} -- filled further down
Upgrade.gain = gainOf

local function extractSkills()
	local groups = {}
	local mainOut = build.calcsTab and build.calcsTab.mainOutput or {}
	local wsCount = getWeaponSetCount()
	local charLvl = math.max(1, num(build.characterLevel or 1))
	local curStr, curDex, curInt = num(mainOut.Str), num(mainOut.Dex), num(mainOut.Int)
	local fullDpsCount = 0
	local simQueue = {}

	for gi, g in ipairs(build.skillsTab.socketGroupList or {}) do
		if g.includeInFullDPS then fullDpsCount = fullDpsCount + 1 end
		local gems = {}
		local activeContext = {}
		local firstActiveName = ""
		for mi, gem in ipairs(g.gemList or {}) do
			local gd = gem.gemData
			local ge = gem.grantedEffect or (gd and gd.grantedEffect)
			local isSupport = (ge and ge.support == true) or false
			local gemName = stripColorCodes(gem.nameSpec or (gd and gd.name) or "Gem")
			if not isSupport and firstActiveName == "" and gemName ~= "" then
				firstActiveName = gemName
			end
			local spiritCost = 0
			if gd and gd.grantedEffect and gd.grantedEffect.levels then
				local lvlData = gd.grantedEffect.levels[gem.level or 1] or gd.grantedEffect.levels[1]
				if lvlData and lvlData.spiritReservationFlat then
					spiritCost = num(lvlData.spiritReservationFlat)
				end
			end

			-- Check if gem is under-leveled relative to character level & attributes
			local advisory = nil
			local curLvl = math.max(1, math.floor(num(gem.level or 1)))
			if (g.enabled ~= false) and (gem.enabled ~= false) and gd and ge and type(ge.levels) == "table" then
				local natMax = num(gd.naturalMaxLevel)
				if natMax <= 0 or not ge.levels[natMax] then
					natMax = #ge.levels
				end
				local charMax = curLvl
				for lvl = natMax, 1, -1 do
					local ld = ge.levels[lvl]
					if ld and num(ld.levelRequirement) <= charLvl then
						charMax = lvl
						break
					end
				end
				if curLvl < charMax then
					local attrMax = curLvl
					local attrBlocker = nil
					for lvl = curLvl + 1, charMax do
						local ld = ge.levels[lvl]
						local reqLvl = ld and num(ld.levelRequirement) or 1
						local rStr = (gd.reqStr and gd.reqStr > 0 and calcLib and calcLib.getGemStatRequirement)
							and calcLib.getGemStatRequirement(reqLvl, gd.reqStr, isSupport) or 0
						local rDex = (gd.reqDex and gd.reqDex > 0 and calcLib and calcLib.getGemStatRequirement)
							and calcLib.getGemStatRequirement(reqLvl, gd.reqDex, isSupport) or 0
						local rInt = (gd.reqInt and gd.reqInt > 0 and calcLib and calcLib.getGemStatRequirement)
							and calcLib.getGemStatRequirement(reqLvl, gd.reqInt, isSupport) or 0
						if rStr > curStr then
							attrBlocker = string.format("Needs %d Str (have %d)", math.ceil(rStr), math.floor(curStr))
							break
						elseif rDex > curDex then
							attrBlocker = string.format("Needs %d Dex (have %d)", math.ceil(rDex), math.floor(curDex))
							break
						elseif rInt > curInt then
							attrBlocker = string.format("Needs %d Int (have %d)", math.ceil(rInt), math.floor(curInt))
							break
						else
							attrMax = lvl
						end
					end
					advisory = {
						groupIndex = gi,
						gemIndex = mi,
						gemName = gemName,
						isSupport = isSupport,
						currentLevel = curLvl,
						charMaxLevel = charMax,
						safeMaxLevel = attrMax,
						dpsGainPct = 0,
						manaCostNow = 0,
						manaCostAtTarget = 0,
						manaPerSecAtTarget = 0,
						manaRegen = num(mainOut.ManaRegenRecovery),
						attrBlocker = attrBlocker,
						manaWarning = nil,
						canUpgradeNow = (attrMax > curLvl),
					}
					local prio = (gi == num(build.mainSocketGroup or 1)) and 3 or (g.includeInFullDPS and 2 or (not isSupport and 1 or 0))
					if attrMax > curLvl then
						simQueue[#simQueue + 1] = {
							prio = prio,
							gi = gi,
							mi = mi,
							grp = g,
							gem = gem,
							adv = advisory,
						}
					end
				end
			end

			gems[#gems + 1] = {
				index = mi,
				gemId = gem.gemId or (gd and gd.id) or "",
				name = gemName,
				level = curLvl,
				quality = num(gem.quality or 0),
				count = num(gem.count or 1),
				enabled = gem.enabled ~= false,
				isSupport = isSupport,
				retired = isSupport and gd ~= nil and not Upgrade.gemExists(gd),
				spiritCost = spiritCost,
				skillMinion = gem.skillMinion or "",
				advisory = advisory,
			}
			if not isSupport and ge then
				local parts = {}
				if ge.parts and type(ge.parts) == "table" then
					for pi, p in ipairs(ge.parts) do
						parts[#parts + 1] = {
							index = pi,
							name = stripColorCodes(p.name or ("Part " .. pi)),
						}
					end
				end
				local statSets = {}
				if ge.statSets and type(ge.statSets) == "table" then
					for si, ss in ipairs(ge.statSets) do
						statSets[#statSets + 1] = {
							index = si,
							label = stripColorCodes(ss.label or ("Set " .. si)),
						}
					end
				end
				local selStatSet = 1
				if type(gem.statSet) == "table" then
					selStatSet = num(gem.statSet[ge.id] or gem.statSet.index or 1)
				end
				local hasMinions = (type(ge.minionList) == "table" and #ge.minionList > 0) or (ge.name == "Raise Spectre")
				activeContext[#activeContext + 1] = {
					gemIndex = mi,
					name = stripColorCodes(gem.nameSpec or ge.name or "Skill"),
					parts = parts,
					selectedPart = num(gem.skillPart or 1),
					statSets = statSets,
					selectedStatSet = selStatSet > 0 and selStatSet or 1,
					count = num(gem.count or 1),
					hasMinions = hasMinions,
					minionName = gem.skillMinion or "",
				}
			end
		end
		-- Determine group-level display active skill list from mainDisplayList if populated
		local displayList = {}
		for _, da in ipairs(g.displaySkillList or {}) do
			local ae = da.activeEffect
			local ge = ae and ae.grantedEffect
			if ge then
				displayList[#displayList + 1] = stripColorCodes(ge.name or "")
			end
		end
		local cleanLabel = stripColorCodes(g.label or "")
		local displayName = (cleanLabel ~= "" and cleanLabel)
			or (displayList[1] and displayList[1] ~= "" and displayList[1])
			or (firstActiveName ~= "" and firstActiveName)
			or ("Skill Group " .. tostring(gi))
		local wsLabel = ""
		if build.skillsTab and build.skillsTab.GetSocketGroupWeaponSetLabel then
			local okLbl, lbl = pcall(function() return build.skillsTab:GetSocketGroupWeaponSetLabel(g) end)
			if okLbl and type(lbl) == "string" then wsLabel = stripColorCodes(lbl) end
		end
		groups[#groups + 1] = {
			index = gi,
			label = cleanLabel,
			displayName = displayName,
			enabled = g.enabled ~= false,
			slot = g.slot or "",
			includeInFullDPS = (g.includeInFullDPS == true),
			groupCount = num(g.groupCount or 1) > 0 and num(g.groupCount or 1) or 1,
			weaponSet = resolveGroupWeaponSetNum(g, wsCount),
			weaponSetLabel = wsLabel,
			mainActiveSkill = num(g.mainActiveSkill or 1),
			displaySkills = displayList,
			activeContext = activeContext,
			gems = gems,
		}
	end

	-- Simulate DPS & Mana Cost / Mana Regen safety for top priority under-leveled gems without mutating saved state
	if #simQueue > 0 and build.calcsTab and build.calcsTab.calcs and build.calcsTab.calcs.buildOutput then
		table.sort(simQueue, function(a, b)
			if a.prio ~= b.prio then return a.prio > b.prio end
			if a.gi ~= b.gi then return a.gi < b.gi end
			return a.mi < b.mi
		end)
		local prevMain = build.mainSocketGroup
		local prevCalcsGrp = build.calcsTab.input and build.calcsTab.input.skill_number
		local function pickManaPerSec(o)
			if not o then return 0 end
			local mps = num(o.ManaPerSecondCost)
			if mps > 0 then return mps end
			return num(o.ManaCost) * math.max(0.5, num(o.Speed))
		end
		local groupBaseCache = {}
		local simCap = math.min(#simQueue, 8)
		for idx = 1, simCap do
			local entry = simQueue[idx]
			local gi = entry.gi
			local grp = entry.grp
			local gem = entry.gem
			local adv = entry.adv
			build.mainSocketGroup = gi
			if build.calcsTab.input then build.calcsTab.input.skill_number = gi end
			if not groupBaseCache[gi] then
				local okB, bEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
				groupBaseCache[gi] = (okB and bEnv and bEnv.player and bEnv.player.output) or {}
			end
			local bOut = groupBaseCache[gi]
			local bDps = dpsOf(bOut)
			local bManaCost = num(bOut.ManaCost)
			local bManaUnres = num(bOut.ManaUnreserved)
			local bManaRegen = num(bOut.ManaRegenRecovery)
			adv.manaCostNow = bManaCost
			adv.manaRegen = bManaRegen

			local origLvl = gem.level
			local targetLvl = adv.safeMaxLevel
			gem.level = targetLvl
			pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
			local okT, tEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
			local tOut = (okT and tEnv and tEnv.player and tEnv.player.output) or nil

			if tOut then
				local tCost = num(tOut.ManaCost)
				local tUnres = num(tOut.ManaUnreserved)
				-- If target level makes single-cast ManaCost exceed unreserved mana, step down to highest payable level
				if tUnres > 0 and tCost > tUnres and tCost > bManaCost then
					local unpayableCost = tCost
					local foundSafe = adv.currentLevel
					local safeOut = bOut
					for tryLvl = targetLvl - 1, adv.currentLevel + 1, -1 do
						gem.level = tryLvl
						pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
						local okS, sEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
						local sOut = (okS and sEnv and sEnv.player and sEnv.player.output) or nil
						if sOut and num(sOut.ManaCost) <= num(sOut.ManaUnreserved) then
							foundSafe = tryLvl
							safeOut = sOut
							break
						end
					end
					adv.safeMaxLevel = foundSafe
					adv.canUpgradeNow = (foundSafe > adv.currentLevel)
					adv.manaWarning = string.format(
						"Lv %d costs %d Mana (exceeds %d unreserved Mana)%s",
						targetLvl,
						math.ceil(unpayableCost),
						math.floor(tUnres),
						foundSafe > adv.currentLevel and ("; safe max is Lv " .. tostring(foundSafe)) or ""
					)
					tOut = safeOut
				end

				local finalDps = dpsOf(tOut)
				local finalCost = num(tOut.ManaCost)
				local finalMps = pickManaPerSec(tOut)
				local finalRegen = num(tOut.ManaRegenRecovery)
				local finalLeech = gainOf(tOut, "Mana")
				local totalRecovery = finalRegen + finalLeech
				adv.dpsGainPct = (bDps > 0 and adv.safeMaxLevel > adv.currentLevel) and pctDiff(finalDps, bDps) or 0
				adv.manaCostAtTarget = finalCost
				adv.manaPerSecAtTarget = finalMps
				if totalRecovery > 0 then adv.manaRegen = totalRecovery end
				if not adv.manaWarning and adv.safeMaxLevel > adv.currentLevel and finalCost > bManaCost and totalRecovery > 0 and finalMps > totalRecovery * 1.15 then
					adv.manaWarning = string.format(
						"Mana cost %d -> %d (%.1f/s spend vs %.1f/s regen+leech)",
						math.floor(bManaCost + 0.5),
						math.floor(finalCost + 0.5),
						finalMps,
						totalRecovery
					)
				end
			end

			gem.level = origLvl
			pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
		end
		build.mainSocketGroup = prevMain
		if build.calcsTab.input then build.calcsTab.input.skill_number = prevCalcsGrp end
		pcall(function() build.calcsTab:BuildOutput() end)
	end

	local advisories = {}
	for _, grp in ipairs(groups) do
		for _, gm in ipairs(grp.gems or {}) do
			if gm.advisory then
				gm.advisory.groupLabel = grp.displayName
				advisories[#advisories + 1] = gm.advisory
			end
		end
	end
	table.sort(advisories, function(a, b)
		local aMain = (a.groupIndex == num(build.mainSocketGroup or 1)) and 1 or 0
		local bMain = (b.groupIndex == num(build.mainSocketGroup or 1)) and 1 or 0
		if aMain ~= bMain then return aMain > bMain end
		if math.abs(a.dpsGainPct - b.dpsGainPct) > 0.05 then return a.dpsGainPct > b.dpsGainPct end
		return (a.safeMaxLevel - a.currentLevel) > (b.safeMaxLevel - b.currentLevel)
	end)

	return {
		mainSocketGroup = num(build.mainSocketGroup or 1),
		fullDPS = num(mainOut.FullDPS),
		fullDPSGroupCount = fullDpsCount,
		advisories = advisories,
		groups = groups,
	}
end

-- Highest stack count PoB 2 states for a setting (F04 "Best case"); nil when it states none
local function stackLimit(varData)
	if varData.var == "multiplierRage" then
		local rage = num(build.calcsTab.mainOutput and build.calcsTab.mainOutput.MaximumRage)
		return rage > 0 and rage or nil
	end
	if type(varData.tooltip) ~= "string" or not tostring(varData.type):find("^count") then return nil end
	return tonumber(varData.tooltip:match("Maximum (%d+)%.") or varData.tooltip:match("up to (%d+) stacks") or varData.tooltip:match("up to a base of (%d+) stacks"))
end

local function extractConfig()
	local options = {}
	local currentSection = "General"
	for _, varData in ipairs(ConfigOptions) do
		if varData.section then
			currentSection = stripColorCodes(varData.section)
		elseif varData.var then
			local ctrl = build.configTab.varControls[varData.var]
			if ctrl then
				local isShown = false
				if type(ctrl.shown) == "function" then
					local ok, s = pcall(ctrl.shown)
					isShown = ok and s == true
				end
				local alreadyActiveFrom = nil
				if type(ctrl.tooltipText) == "function" then
					local ok, tt = pcall(ctrl.tooltipText)
					if ok and type(tt) == "string" then
						local clean = stripColorCodes(tt)
						local src = clean:match("Already active from:%s*([^\n]+)")
						if src then
							alreadyActiveFrom = src:gsub("%s+$", "")
						end
					end
				elseif type(ctrl.tooltipText) == "string" then
					local clean = stripColorCodes(ctrl.tooltipText)
					local src = clean:match("Already active from:%s*([^\n]+)")
					if src then
						alreadyActiveFrom = src:gsub("%s+$", "")
					end
				end
				local val = build.configTab.input[varData.var]
				if val == nil then
					val = varData.defaultState
				end
				local listItems = nil
				if varData.type == "list" and type(varData.list) == "table" then
					listItems = {}
					for _, li in ipairs(varData.list) do
						listItems[#listItems + 1] = {
							val = li.val,
							label = stripColorCodes(li.label or tostring(li.val)),
						}
					end
				end
				-- Include options that are currently relevant, already active, or explicitly set
				local isSet = (val ~= nil and val ~= false and val ~= "" and val ~= 0)
				if isShown or alreadyActiveFrom ~= nil or isSet or varData.var == "resistancePenalty" or varData.var == "enemyIsBoss" then
					options[#options + 1] = {
						var = varData.var,
						section = currentSection,
						label = stripColorCodes(varData.label or varData.var),
						type = varData.type or "check",
						value = val,
						placeholder = varData.defaultPlaceholderState,
						max = stackLimit(varData),
						shown = isShown,
						alreadyActiveFrom = alreadyActiveFrom,
						list = listItems,
					}
				end
			end
		end
	end
	local cfgSet = build.configTab.configSets and build.configTab.configSets[build.configTab.activeConfigSetId]
	local activeCustomMods = build.configTab.input.customMods or ""
	local customModsList = {}
	if cfgSet and cfgSet.customModsList and #cfgSet.customModsList > 0 then
		local parts = {}
		for idx, blk in ipairs(cfgSet.customModsList) do
			local bTitle = stripColorCodes(blk.title or ("Block " .. idx))
			local bText = tostring(blk.text or "")
			local bEnabled = (blk.enabled ~= false)
			customModsList[#customModsList + 1] = {
				title = bTitle,
				text = bText,
				enabled = bEnabled,
			}
			if bEnabled and #bText > 0 then
				parts[#parts + 1] = bText
			end
		end
		if #parts > 0 then
			activeCustomMods = table.concat(parts, "\n")
		end
	elseif activeCustomMods ~= "" then
		customModsList[#customModsList + 1] = {
			title = "Custom",
			text = tostring(activeCustomMods),
			enabled = true,
		}
	end
	return {
		options = options,
		customMods = activeCustomMods,
		customModsList = customModsList,
		enemyIsBoss = build.configTab.input.enemyIsBoss or "None",
		notes = (build.notesTab and build.notesTab.controls and build.notesTab.controls.edit and build.notesTab.controls.edit.buf) or "",
	}
end

-- PoB 2's Calcs page keeps its own choice of skill, part and stat set. PathTune has one choice, so the page follows it for this run.
local function calcsEnv()
	local undo = {}
	local function set(tab, key, value)
		undo[#undo + 1] = { tab, key, tab[key] }
		tab[key] = value
	end
	set(build.calcsTab.input, "skill_number", build.mainSocketGroup)
	for _, grp in ipairs(build.skillsTab.socketGroupList) do
		set(grp, "mainActiveSkillCalcs", grp.mainActiveSkill)
		for _, gm in ipairs(grp.gemList) do
			set(gm, "statSetCalcs", gm.statSet and copyTable(gm.statSet, true))
			set(gm, "skillPartCalcs", gm.skillPart)
		end
	end
	local ok, env = pcall(build.calcsTab.calcs.buildOutput, build, "CALCS")
	for i = #undo, 1, -1 do undo[i][1][undo[i][2]] = undo[i][3] end
	if not ok then error(env, 0) end
	return env
end

local survivalSummary -- set below, once the Survival Coach helpers exist

local function extractSnapshot()
	local spec = build.spec
	local pointsUsed, ascUsed = 0, 0
	if spec and spec.CountAllocNodes then
		local w1, w2, w3, _
		pointsUsed, ascUsed, _, _, w1, w2, w3 = spec:CountAllocNodes()
		-- Points used in one weapon set only are shared, as in PoB 2's Build.lua
		pointsUsed = pointsUsed - (num(w1) + num(w2) + num(w3) - math.max(num(w1), num(w2), num(w3)))
	end
	local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
	local wsCount = getWeaponSetCount()
	local rawWarnings = (build.controls and build.controls.warnings and build.controls.warnings.lines) or {}
	local warnings = {}
	local seenWarn = {}
	for _, w in ipairs(rawWarnings) do
		local cw = stripColorCodes(w)
		if cw ~= "" and not seenWarn[cw] then
			seenWarn[cw] = true
			warnings[#warnings + 1] = cw
		end
	end

	local equippedByItem = {}
	local gearSlots = {}
	for _, slotName in ipairs(getDisplaySlots(wsCount)) do
		local slotCtrl = build.itemsTab.slots[slotName]
		local itemId = slotCtrl and slotCtrl.selItemId or 0
		local item = itemId > 0 and build.itemsTab.items[itemId] or nil
		if itemId > 0 then
			equippedByItem[itemId] = equippedByItem[itemId] or {}
			equippedByItem[itemId][#equippedByItem[itemId] + 1] = slotName
		end
		local summary = itemSummary(item)
		local isActive = true
		if slotName:find("Flask") or slotName:find("Charm") then
			isActive = (slotCtrl and slotCtrl.active == true)
				or (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet[slotName] and build.itemsTab.activeItemSet[slotName].active == true)
				or false
		end
		local occ2H, occName = false, ""
		if item == nil and slotName:find("^Weapon 2") then
			occ2H, occName = checkOffhandOccupiedBy2H(slotName)
		end
		gearSlots[#gearSlots + 1] = {
			slotName = slotName,
			itemId = itemId,
			empty = (item == nil),
			occupiedBy2H = occ2H,
			occupiedByName = occName,
			active = isActive,
			name = summary and summary.name or (occ2H and ("(2H: " .. occName .. ")") or ""),
			baseName = summary and summary.baseName or "",
			rarity = summary and summary.rarity or "EMPTY",
			type = summary and summary.type or "",
			raw = summary and summary.raw or "",
			mods = summary and summary.mods or {},
			implicitMods = summary and summary.implicitMods or {},
			explicitMods = summary and summary.explicitMods or {},
			quality = summary and summary.quality or 0,
			sockets = summary and summary.sockets or 0,
			usedRunes = summary and summary.usedRunes or 0,
			corrupted = summary and summary.corrupted or false,
			requirements = summary and summary.requirements or nil,
			armourData = summary and summary.armourData or nil,
			weaponData = summary and summary.weaponData or nil,
			isWeaponSwap = (slotName:find("Swap") ~= nil or slotName:find("Set 3") ~= nil),
		}
	end

	-- Allocated jewel sockets on the passive tree
	local jewelSlots = {}
	for slotName, slotCtrl in pairs(build.itemsTab.slots or {}) do
		if slotCtrl.nodeId and spec and spec.nodes and spec.nodes[slotCtrl.nodeId] and spec.nodes[slotCtrl.nodeId].alloc then
			local jId = num(slotCtrl.selItemId)
			local jItem = jId > 0 and build.itemsTab.items[jId] or nil
			if jId > 0 then
				equippedByItem[jId] = equippedByItem[jId] or {}
				equippedByItem[jId][#equippedByItem[jId] + 1] = slotName
			end
			local jSum = itemSummary(jItem)
			jewelSlots[#jewelSlots + 1] = {
				nodeId = num(slotCtrl.nodeId),
				slotName = slotName,
				itemId = jId,
				empty = (jItem == nil),
				name = jSum and jSum.name or "",
				baseName = jSum and jSum.baseName or "",
				rarity = jSum and jSum.rarity or "EMPTY",
				raw = jSum and jSum.raw or "",
				mods = jSum and jSum.mods or {},
			}
		end
	end
	table.sort(jewelSlots, function(a, b) return a.nodeId < b.nodeId end)

	-- Build Item Bench (all items stored in build.itemsTab.items)
	local benchItems = {}
	for _, iid in ipairs(build.itemsTab.itemOrderList or {}) do
		local it = build.itemsTab.items[iid]
		if it then
			local s = itemSummary(it)
			if s then
				s.equippedIn = equippedByItem[iid] or {}
				benchItems[#benchItems + 1] = s
			end
		end
	end

	local className = (spec and spec.curClass and spec.curClass.name) or "Unknown"
	local ascName = (spec and spec.curAscendClass and spec.curAscendClass.name) or "None"
	local maxPts = 99 + num(build.maxWeaponSets or 24) + num(build.calcsTab.mainOutput and build.calcsTab.mainOutput.ExtraPoints)
	local mainOut = build.calcsTab.mainOutput
	local resistState = extractResistState(mainOut)
	local coachHints = extractCoachHints(mainOut, resistState)

	return {
		meta = {
			name = stripColorCodes(build.buildName or "Untitled Build"),
			level = num(build.characterLevel or 1),
			className = className,
			ascendClassName = ascName,
			league = lastImportedLeague,
			weaponSet = weaponSet,
			weaponSetCount = wsCount,
			pobVersion = tostring(launch.versionNumber or "1.0"),
			pobCommit = "cce19dd",
			pointsUsed = num(pointsUsed),
			pointsMax = num(maxPts),
			ascUsed = num(ascUsed),
			ascMax = 8,
		},
		vitals = extractVitals(mainOut),
		resistState = resistState,
		coachHints = coachHints,
		survival = survivalSummary(mainOut or {}, resistState),
		warnings = warnings,
		gear = gearSlots,
		benchItems = benchItems,
		jewelSlots = jewelSlots,
		weakestSlots = computeWeakestSlots(),
		skills = extractSkills(),
		tree = extractTree(),
		sets = extractSets(),
		config = extractConfig(),
	}
end

local boot_ms = math.floor((os.clock() - boot_t0) * 1000)

-- Helper: map UI slot or PoE 2 item-type filter to PoB 2 item base types
local SLOT_TO_BASE_TYPES = {
	["Helmet"] = { ["Helmet"] = true },
	["Body Armour"] = { ["Body Armour"] = true },
	["Gloves"] = { ["Gloves"] = true },
	["Boots"] = { ["Boots"] = true },
	["Amulet"] = { ["Amulet"] = true },
	["Ring 1"] = { ["Ring"] = true },
	["Ring 2"] = { ["Ring"] = true },
	["Ring"] = { ["Ring"] = true },
	["Belt"] = { ["Belt"] = true },
	["Flask"] = { ["Flask"] = true },
	["Flask 1"] = { ["Flask"] = true },
	["Flask 2"] = { ["Flask"] = true },
	["Charm"] = { ["Charm"] = true },
	["Charm 1"] = { ["Charm"] = true },
	["Charm 2"] = { ["Charm"] = true },
	["Charm 3"] = { ["Charm"] = true },
	["Jewel"] = { ["Jewel"] = true },
	-- Exact PoE 2 1-Handed Weapons
	["One Hand Sword"] = { ["One Hand Sword"] = true, ["Thrusting One Hand Sword"] = true },
	["One Hand Mace"] = { ["One Hand Mace"] = true },
	["One Hand Axe"] = { ["One Hand Axe"] = true },
	["Dagger"] = { ["Dagger"] = true },
	["Claw"] = { ["Claw"] = true },
	["Flail"] = { ["Flail"] = true },
	["Spear"] = { ["Spear"] = true },
	["Wand"] = { ["Wand"] = true },
	["Sceptre"] = { ["Sceptre"] = true },
	-- Exact PoE 2 2-Handed Weapons
	["Two Hand Sword"] = { ["Two Hand Sword"] = true },
	["Two Hand Mace"] = { ["Two Hand Mace"] = true },
	["Two Hand Axe"] = { ["Two Hand Axe"] = true },
	["Quarterstaff"] = { ["Quarterstaff"] = true },
	["Bow"] = { ["Bow"] = true },
	["Crossbow"] = { ["Crossbow"] = true },
	["Staff"] = { ["Staff"] = true },
	["Talisman"] = { ["Talisman"] = true },
	-- Exact PoE 2 Off-Hand Types
	["Shield"] = { ["Shield"] = true, ["Targe"] = true, ["Crest Shield"] = true, ["Tower Shield"] = true },
	["Buckler"] = { ["Buckler"] = true },
	["Focus"] = { ["Focus"] = true },
	["Quiver"] = { ["Quiver"] = true },
}

local SHIELD_TYPES = {
	["Shield"] = true,
	["Targe"] = true,
	["Buckler"] = true,
	["Crest Shield"] = true,
	["Tower Shield"] = true,
}

local OFFHAND_ONLY_TYPES = {
	["Shield"] = true,
	["Targe"] = true,
	["Buckler"] = true,
	["Crest Shield"] = true,
	["Tower Shield"] = true,
	["Focus"] = true,
	["Quiver"] = true,
}

local SLOT_TO_RUNE_TYPE = {
	["Helmet"] = "armour",
	["Body Armour"] = "body armour",
	["Gloves"] = "armour",
	["Boots"] = "boots",
	["Weapon 1"] = "weapon",
	["Weapon 1 Swap"] = "weapon",
	["Weapon 1 Set 3"] = "weapon",
	["Weapon 2"] = "weapon",
	["Weapon 2 Swap"] = "weapon",
	["Weapon 2 Set 3"] = "weapon",
}

local SLOT_TO_TRADE_CAT = {
	["Helmet"] = "armour.helmet",
	["Body Armour"] = "armour.chest",
	["Gloves"] = "armour.gloves",
	["Boots"] = "armour.boots",
	["Amulet"] = "accessory.amulet",
	["Ring 1"] = "accessory.ring",
	["Ring 2"] = "accessory.ring",
	["Belt"] = "accessory.belt",
	["Weapon 1"] = "weapon",
	["Weapon 1 Swap"] = "weapon",
	["Weapon 1 Set 3"] = "weapon",
	["Weapon 2"] = "weapon",
	["Weapon 2 Swap"] = "weapon",
	["Weapon 2 Set 3"] = "weapon",
	["Flask 1"] = "flask",
	["Flask 2"] = "flask",
}

local TRADE_STAT_SPECS = {
	-- Explicit PoE 2 trade stat hashes (verified against Data/ModItem.lua & Data/TradeSiteStats.lua)
	-- Eligibility for any slot is strictly gated by getSlotSpawnableHashes(slotName, baseItemText) against data.itemMods.Item!
	{ id = "explicit.stat_3299347043", hash = 3299347043, label = "+# to maximum Life", test = "+80 to maximum Life", kind = "life", sample = 80, scope = "any" },
	{ id = "explicit.stat_3489782002", hash = 3489782002, label = "+# to maximum Energy Shield", test = "+60 to maximum Energy Shield", kind = "es", sample = 60, scope = "any" },
	{ id = "explicit.stat_1050105434", hash = 1050105434, label = "+# to maximum Mana", test = "+60 to maximum Mana", kind = "mana", sample = 60, scope = "any" },
	{ id = "explicit.stat_3981240776", hash = 3981240776, label = "+# to Spirit", test = "+30 to Spirit", kind = "spirit", sample = 30, scope = "any" },
	{ id = "explicit.stat_4080418644", hash = 4080418644, label = "+# to Strength", test = "+25 to Strength", kind = "str", sample = 25, scope = "any" },
	{ id = "explicit.stat_3261801346", hash = 3261801346, label = "+# to Dexterity", test = "+25 to Dexterity", kind = "dex", sample = 25, scope = "any" },
	{ id = "explicit.stat_328541901", hash = 328541901, label = "+# to Intelligence", test = "+25 to Intelligence", kind = "int", sample = 25, scope = "any" },
	{ id = "explicit.stat_1379411836", hash = 1379411836, label = "+# to all Attributes", test = "+16 to all Attributes", kind = "allAttr", sample = 16, scope = "any" },
	{ id = "explicit.stat_3372524247", hash = 3372524247, label = "+#% to Fire Resistance", test = "+30% to Fire Resistance", kind = "fireRes", sample = 30, scope = "any", resKey = "fire" },
	{ id = "explicit.stat_4220027924", hash = 4220027924, label = "+#% to Cold Resistance", test = "+30% to Cold Resistance", kind = "coldRes", sample = 30, scope = "any", resKey = "cold" },
	{ id = "explicit.stat_1671376347", hash = 1671376347, label = "+#% to Lightning Resistance", test = "+30% to Lightning Resistance", kind = "lightRes", sample = 30, scope = "any", resKey = "lightning" },
	{ id = "explicit.stat_2901986750", hash = 2901986750, label = "+#% to all Elemental Resistances", test = "+15% to all Elemental Resistances", kind = "allRes", sample = 15, scope = "any" },
	{ id = "explicit.stat_2923486259", hash = 2923486259, label = "+#% to Chaos Resistance", test = "+20% to Chaos Resistance", kind = "chaosRes", sample = 20, scope = "any", resKey = "chaos" },
	{ id = "explicit.stat_809229260", hash = 809229260, label = "+# to Armour", test = "+150 to Armour", kind = "armour", sample = 150, scope = "any" },
	{ id = "explicit.stat_2144192055", hash = 2144192055, label = "+# to Evasion Rating", test = "+150 to Evasion Rating", kind = "evasion", sample = 150, scope = "any" },
	{ id = "explicit.stat_1062208444", hash = 1062208444, label = "#% increased Armour", test = "60% increased Armour", kind = "armourPct", sample = 60, scope = "nonweapon" },
	{ id = "explicit.stat_124859000", hash = 124859000, label = "#% increased Evasion Rating", test = "60% increased Evasion Rating", kind = "evasionPct", sample = 60, scope = "nonweapon" },
	{ id = "explicit.stat_4015621042", hash = 4015621042, label = "#% increased Energy Shield", test = "60% increased Energy Shield", kind = "esPct", sample = 60, scope = "nonweapon" },
	{ id = "explicit.stat_3321629045", hash = 3321629045, label = "#% increased Armour and Energy Shield", test = "50% increased Armour and Energy Shield", kind = "armEsPct", sample = 50, scope = "nonweapon" },
	{ id = "explicit.stat_3362812763", hash = 3362812763, label = "#% of Armour also applies to Elemental Damage", test = "+30% of Armour also applies to Elemental Damage", kind = "armEle", sample = 30, scope = "nonweapon" },
	{ id = "explicit.stat_2250533757", hash = 2250533757, label = "#% increased Movement Speed", test = "25% increased Movement Speed", kind = "ms", sample = 25, scope = "boots", alwaysKeepMeta = true },
	{ id = "explicit.stat_681332047", hash = 681332047, label = "#% increased Attack Speed", test = "12% increased Attack Speed", kind = "as", sample = 12, scope = "nonweapon" },
	{ id = "explicit.stat_210067635", hash = 210067635, label = "#% increased Attack Speed (Local)", test = "18% increased Attack Speed", kind = "asLocal", sample = 18, scope = "weapon" },
	{ id = "explicit.stat_2891184298", hash = 2891184298, label = "#% increased Cast Speed", test = "16% increased Cast Speed", kind = "cs", sample = 16, scope = "any" },
	{ id = "explicit.stat_2375316951", hash = 2375316951, label = "#% increased Critical Hit Chance", test = "25% increased Critical Hit Chance", kind = "crit", sample = 25, scope = "any" },
	{ id = "explicit.stat_3556824919", hash = 3556824919, label = "#% increased Critical Damage Bonus", test = "30% increased Critical Damage Bonus", kind = "critDmg", sample = 30, scope = "any" },
	{ id = "explicit.stat_2974417149", hash = 2974417149, label = "#% increased Spell Damage", test = "45% increased Spell Damage", kind = "spell", sample = 45, scope = "any" },
	{ id = "explicit.stat_2231156303", hash = 2231156303, label = "#% increased Lightning Damage", test = "45% increased Lightning Damage", kind = "lightPct", sample = 45, scope = "any" },
	{ id = "explicit.stat_3962278098", hash = 3962278098, label = "#% increased Fire Damage", test = "45% increased Fire Damage", kind = "firePct", sample = 45, scope = "any" },
	{ id = "explicit.stat_3291658075", hash = 3291658075, label = "#% increased Cold Damage", test = "45% increased Cold Damage", kind = "coldPct", sample = 45, scope = "any" },
	{ id = "explicit.stat_387439868", hash = 387439868, label = "#% increased Elemental Damage with Attacks", test = "30% increased Elemental Damage with Attacks", kind = "wed", sample = 30, scope = "any" },
	{ id = "explicit.stat_3141070085", hash = 3141070085, label = "#% increased Elemental Damage", test = "25% increased Elemental Damage", kind = "ele", sample = 25, scope = "any" },
	{ id = "explicit.stat_803737631", hash = 803737631, label = "+# to Accuracy Rating", test = "+150 to Accuracy Rating", kind = "acc", sample = 150, scope = "any" },
	{ id = "explicit.stat_1037193709", hash = 1037193709, label = "Adds # to # Cold Damage", test = "Adds 15 to 25 Cold Damage", kind = "coldDmg", sample = 20, scope = "any" },
	{ id = "explicit.stat_3336890334", hash = 3336890334, label = "Adds # to # Lightning Damage", test = "Adds 5 to 45 Lightning Damage", kind = "lightDmg", sample = 25, scope = "any" },
	{ id = "explicit.stat_709508406", hash = 709508406, label = "Adds # to # Fire Damage", test = "Adds 15 to 25 Fire Damage", kind = "fireDmg", sample = 20, scope = "any" },
	{ id = "explicit.stat_674553446", hash = 674553446, label = "Adds # to # Chaos Damage to Attacks", test = "Adds 10 to 20 Chaos Damage to Attacks", kind = "chaosDmg", sample = 15, scope = "any" },
	{ id = "explicit.stat_2557965901", hash = 2557965901, label = "Leech #% of Physical Attack Damage as Life", test = "Leech 5% of Physical Attack Damage as Life", kind = "lifeLeech", sample = 5, scope = "any" },
	{ id = "explicit.stat_707457662", hash = 707457662, label = "Leech #% of Physical Attack Damage as Mana", test = "Leech 4% of Physical Attack Damage as Mana", kind = "manaLeech", sample = 4, scope = "any" },
	-- Martial & Caster weapon-specific local/skill probes
	{ id = "explicit.stat_1509134228", hash = 1509134228, label = "#% increased Physical Damage", test = "100% increased Physical Damage", kind = "physLocal", sample = 100, scope = "weapon" },
	{ id = "explicit.stat_1940865751", hash = 1940865751, label = "Adds # to # Physical Damage", test = "Adds 25 to 45 Physical Damage", kind = "physFlat", sample = 35, scope = "weapon" },
	{ id = "explicit.stat_9187492", hash = 9187492, label = "+# to Level of all Melee Skills", test = "+2 to Level of all Melee Skills", kind = "lvlMelee", sample = 2, scope = "any" },
	{ id = "explicit.stat_1202301673", hash = 1202301673, label = "+# to Level of all Projectile Skills", test = "+2 to Level of all Projectile Skills", kind = "lvlProj", sample = 2, scope = "any" },
	{ id = "explicit.stat_124131830", hash = 124131830, label = "+# to Level of all Spell Skills", test = "+2 to Level of all Spell Skills", kind = "lvlSpell", sample = 2, scope = "any" },
	{ id = "explicit.stat_3035140377", hash = 3035140377, label = "+# to Level of all Attack Skills", test = "+2 to Level of all Attack Skills", kind = "lvlAtk", sample = 2, scope = "any" },
	{ id = "explicit.stat_2162097452", hash = 2162097452, label = "+# to Level of all Minion Skills", test = "+2 to Level of all Minion Skills", kind = "lvlMin", sample = 2, scope = "any" },
}

local CraftHelpers = {}

function CraftHelpers.buildBaseTagSet(baseInfo)
	local tags = { default = true }
	if type(baseInfo) == "table" and type(baseInfo.tags) == "table" then
		for k, v in pairs(baseInfo.tags) do
			if v and k ~= "demigods" and k ~= "not_for_sale" and not tostring(k):find("_basetype$") then
				tags[k] = true
			end
		end
	end
	return tags
end

function CraftHelpers.mergeBaseTagSets(dst, src)
	for k, v in pairs(src or {}) do
		if v then dst[k] = true end
	end
	return dst
end

function CraftHelpers.canModSpawnOnTags(mod, tagSet)
	if type(mod) ~= "table" or type(mod.weightKey) ~= "table" or type(mod.weightVal) ~= "table" then
		return false
	end
	for i, key in ipairs(mod.weightKey) do
		if tagSet[key] then
			return (num(mod.weightVal[i]) > 0)
		end
	end
	return false
end

function CraftHelpers.normalizeModTemplate(line)
	local s = stripColorCodes(tostring(line or "")):lower()
	s = s:gsub("%(([%d%.%-]+) to ([%d%.%-]+)%)", "#")
	s = s:gsub("%(([%d%.%-]+)%-([%d%.%-]+)%)", "#")
	s = s:gsub("[%+%-]?%d+%.?%d*", "#")
	s = s:gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
	s = s:gsub("# %%", "#%%")
	s = s:gsub("%+#", "#")
	return s
end

function CraftHelpers.formatBaseStats(baseInfo)
	local req = (type(baseInfo) == "table" and type(baseInfo.req) == "table") and baseInfo.req or {}
	local weaponStats = ""
	local armourStats = ""
	if type(baseInfo) == "table" and type(baseInfo.weapon) == "table" then
		local w = baseInfo.weapon
		local parts = {}
		if num(w.PhysicalMax) > 0 then
			parts[#parts + 1] = string.format("%d-%d Phys", num(w.PhysicalMin), num(w.PhysicalMax))
		end
		if num(w.AttackRateBase) > 0 then
			parts[#parts + 1] = string.format("%.2f APS", num(w.AttackRateBase))
		end
		if num(w.CritChanceBase) > 0 then
			parts[#parts + 1] = string.format("%.2f%% Crit", num(w.CritChanceBase))
		end
		weaponStats = table.concat(parts, " · ")
	end
	if type(baseInfo) == "table" and type(baseInfo.armour) == "table" then
		local a = baseInfo.armour
		local parts = {}
		if num(a.Armour) > 0 then parts[#parts + 1] = string.format("%d AR", num(a.Armour)) end
		if num(a.Evasion) > 0 then parts[#parts + 1] = string.format("%d EV", num(a.Evasion)) end
		if num(a.EnergyShield) > 0 then parts[#parts + 1] = string.format("%d ES", num(a.EnergyShield)) end
		if num(a.BlockChance) > 0 then parts[#parts + 1] = string.format("%d%% Block", num(a.BlockChance)) end
		armourStats = table.concat(parts, " · ")
	end
	return num(req.str), num(req.dex), num(req.int), weaponStats, armourStats
end

function CraftHelpers.detectBuildArchetype()
	local out = (build and build.calcsTab and build.calcsTab.mainOutput) or {}
	local gi = math.floor(tonumber(build and build.mainSocketGroup or 1))
	local grp = build and build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi] or nil
	local mainEnv = build and build.calcsTab and build.calcsTab.mainEnv or nil
	local activeSkill = nil
	if grp and mainEnv and mainEnv.player and mainEnv.player.activeSkillList then
		for _, as in ipairs(mainEnv.player.activeSkillList) do
			if as.socketGroup == grp then
				activeSkill = as
				break
			end
		end
	end
	local ge = activeSkill and activeSkill.activeEffect and activeSkill.activeEffect.grantedEffect or nil
	local skillName = (ge and ge.name and stripColorCodes(ge.name)) or (grp and grp.displayName) or ""
	local skillTypes = (ge and ge.skillTypes) or {}
	local stMap = SkillType or {}

	local ws = (build and build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
	local w1Key = (ws == 2 and "Weapon 1 Swap") or (ws == 3 and "Weapon 1 Set 3") or "Weapon 1"
	local w1Slot = build and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots[w1Key] or nil
	local w1Item = w1Slot and num(w1Slot.selItemId) > 0 and build.itemsTab.items[w1Slot.selItemId] or nil
	local wType = (w1Item and ((w1Item.base and w1Item.base.type) or w1Item.type)) or ""

	local primaryKind = "melee"
	if (stMap.Minion and skillTypes[stMap.Minion]) or (stMap.CreatesMinion and skillTypes[stMap.CreatesMinion]) or (not ge and wType == "Sceptre") then
		primaryKind = "minion"
	elseif (stMap.Spell and skillTypes[stMap.Spell]) and not (stMap.Attack and skillTypes[stMap.Attack]) then
		primaryKind = "spell"
	elseif wType == "Crossbow" then
		primaryKind = "crossbow"
	elseif wType == "Bow" or (stMap.RangedAttack and skillTypes[stMap.RangedAttack]) then
		primaryKind = "bow"
	elseif wType == "Wand" or wType == "Staff" then
		primaryKind = "spell"
	end

	-- PoB 2 keeps the average hit per damage type in <Type>StoredCombinedAvg. Minion skills keep it on the minion.
	local src = minionDps(out) > 0 and out.Minion or out
	local perSec = num(src.Speed) > 0 and num(src.Speed) or 1
	local function hitDps(damageType) return num(src[damageType .. "StoredCombinedAvg"]) * perSec end
	local totalEle = hitDps("Fire") + hitDps("Cold") + hitDps("Lightning") + num(src.IgniteDPS)
	local totalChaos = hitDps("Chaos") + num(src.PoisonDPS)
	local totalPhys = hitDps("Physical") + num(src.BleedDPS)
	local damageStyle = "physical"
	if totalEle > totalPhys and totalEle >= totalChaos then
		damageStyle = "elemental"
	elseif totalChaos > totalPhys and totalChaos > totalEle then
		damageStyle = "chaos"
	end

	local ar, ev, es = num(out.Armour), num(out.Evasion), num(out.EnergyShield)
	local topDef = math.max(ar, ev, es)
	local defenseStyle = "hybrid"
	if topDef > 0 then
		if ar >= ev * 1.4 and ar >= es * 1.4 then defenseStyle = "armour"
		elseif ev >= ar * 1.4 and ev >= es * 1.4 then defenseStyle = "evasion"
		elseif es >= ar * 1.4 and es >= ev * 1.4 then defenseStyle = "es"
		else defenseStyle = "hybrid" end
	end

	-- A little energy shield from a belt or amulet does not make it a defence of this build
	local usesEs = defenseStyle == "es" or es >= 0.15 * math.max(1, num(out.Life))
	local usesCrit = num(src.CritChance) >= 15
	local kindLabel = ({ melee = "Melee", bow = "Bow", crossbow = "Crossbow", spell = "Spell", minion = "Minion" })[primaryKind] or "Attack"
	local dmgLabel = ({ physical = "Physical", elemental = "Elemental", chaos = "Chaos" })[damageStyle] or ""
	local defLabel = ({ armour = "Armour", evasion = "Evasion", es = "Energy Shield", hybrid = "Hybrid" })[defenseStyle] or ""
	local label = kindLabel .. " " .. dmgLabel .. " · " .. defLabel
	if usesCrit then label = label .. " Crit" end
	return {
		primaryKind = primaryKind,
		damageStyle = damageStyle,
		defenseStyle = defenseStyle,
		usesCrit = usesCrit,
		usesEs = usesEs,
		skillName = skillName,
		weaponType = wType,
		label = label,
	}
end

function CraftHelpers.classifyModMetaTier(modOrGroup, modTags, archetype, slotName)
	local grp = type(modOrGroup) == "table" and tostring(modOrGroup.group or "") or tostring(modOrGroup or "")
	local lower = grp:lower()
	local sn = tostring(slotName or "")
	local isWeapon = (sn:find("^Weapon 1") ~= nil)
		or (data and data.weaponTypeInfo and data.weaponTypeInfo[sn] ~= nil)
		or sn == "1H Weapon" or sn == "2H Weapon" or sn == "Sceptre"
	local isBoots = (sn == "Boots")
	local isGloves = (sn == "Gloves")
	local isAmulet = (sn == "Amulet")
	local isArmour = (sn == "Body Armour" or sn == "Helmet" or sn == "Gloves" or sn == "Boots")
	local arch = archetype or { primaryKind = "melee", damageStyle = "physical", defenseStyle = "armour", usesCrit = false }

	-- Core build-defining affixes
	if isBoots and lower:find("movementvelocity") then return "core" end
	if lower == "increasedlife" and arch.defenseStyle ~= "es" then return "core" end
	if (lower == "basespirit" or lower:find("spirit")) and (slotName == "Body Armour" or isAmulet or slotName == "Sceptre") then return "core" end
	if arch.primaryKind == "melee" or arch.primaryKind == "bow" or arch.primaryKind == "crossbow" then
		if lower == "localphysicaldamagepercent" or lower == "localaddedphysicaldamage" or lower == "localincreasedattackspeed" then return "core" end
		if lower:find("globalincreasemeleeskillgemlevel") and (isWeapon or isGloves or isAmulet) and arch.primaryKind == "melee" then return "core" end
		if lower:find("globalincreaseprojectileskillgemlevel") and (arch.primaryKind == "bow" or arch.primaryKind == "crossbow") then return "core" end
		if lower == "increasedattackspeed" and (isGloves or slotName == "Quiver") then return "core" end
	elseif arch.primaryKind == "spell" then
		if lower:find("globalincreasespellskillgemlevel") or lower:find("spelldamage") or lower:find("castspeed") then return "core" end
	elseif arch.primaryKind == "minion" then
		if lower:find("minionspellskillgemlevel") or lower:find("minionskillgemlevel") or lower:find("spirit") then return "core" end
	end
	if isArmour and arch.defenseStyle == "armour" and lower == "armourappliestoelementaldamage" then return "core" end
	if isArmour and arch.defenseStyle == "es" and (lower:find("energyshield")) then return "core" end

	if lower:find("energyshield") and arch.usesEs == false then return "" end

	-- Popular meta affixes
	if lower:find("fireresistance") or lower:find("coldresistance") or lower:find("lightningresistance") or lower:find("chaosresistance") or lower == "allresistances" then
		return "popular"
	end
	if lower == "strength" or lower == "dexterity" or lower == "intelligence" or lower == "allattributes" then return "popular" end
	if lower:find("armour") and arch.defenseStyle ~= "es" and arch.defenseStyle ~= "evasion" then return "popular" end
	if lower:find("evasion") and (arch.defenseStyle == "evasion" or arch.defenseStyle == "hybrid") then return "popular" end
	if lower:find("energyshield") and (arch.defenseStyle == "es" or arch.defenseStyle == "hybrid") then return "popular" end
	if arch.usesCrit and (lower:find("critical") or lower:find("crit")) then return "popular" end
	if arch.damageStyle == "elemental" and (lower:find("elemental") or lower:find("firedamage") or lower:find("colddamage") or lower:find("lightningdamage")) then
		return "popular"
	end
	if (lower == "increasedlife" and arch.defenseStyle == "es") then return "popular" end
	return ""
end

function CraftHelpers.classifyTradeKindMeta(kind, archetype, slotName)
	local arch = archetype or { primaryKind = "melee", damageStyle = "physical", defenseStyle = "armour", usesCrit = false }
	local isBoots = (slotName == "Boots")
	local isGloves = (slotName == "Gloves")
	local isAmulet = (slotName == "Amulet")
	local isArmour = (slotName == "Body Armour" or slotName == "Helmet" or slotName == "Gloves" or slotName == "Boots")
	local isWeapon = tostring(slotName or ""):find("^Weapon 1") ~= nil
	if kind == "ms" and isBoots then return "core" end
	if kind == "life" and arch.defenseStyle ~= "es" then return "core" end
	if kind == "spirit" and (slotName == "Body Armour" or isAmulet or arch.primaryKind == "minion") then return "core" end
	if arch.primaryKind == "melee" then
		if isWeapon and (kind == "physLocal" or kind == "physFlat" or kind == "asLocal" or kind == "lvlMelee") then return "core" end
		if (isGloves or isAmulet) and kind == "lvlMelee" then return "core" end
		if isGloves and kind == "as" then return "core" end
		if kind == "lvlAtk" or kind == "as" or kind == "asLocal" then return "meta" end
	elseif arch.primaryKind == "bow" or arch.primaryKind == "crossbow" then
		if isWeapon and (kind == "physLocal" or kind == "physFlat" or kind == "asLocal" or kind == "lvlProj") then return "core" end
		if kind == "lvlProj" or kind == "lvlAtk" or kind == "as" or kind == "wed" then return "meta" end
	elseif arch.primaryKind == "spell" then
		if kind == "lvlSpell" or kind == "spell" or kind == "cs" then return "core" end
		if kind == "lightPct" or kind == "firePct" or kind == "coldPct" or kind == "ele" or kind == "mana" then return "meta" end
	elseif arch.primaryKind == "minion" then
		if kind == "lvlMin" or kind == "spirit" then return "core" end
	end
	if isArmour and arch.defenseStyle == "armour" and (kind == "armEle" or kind == "armourPct" or kind == "armour") then
		return (kind == "armEle") and "core" or "meta"
	end
	if isArmour and arch.defenseStyle == "es" and (kind == "es" or kind == "esPct") then return "core" end
	if isArmour and arch.defenseStyle == "evasion" and (kind == "evasion" or kind == "evasionPct") then return "meta" end
	if kind == "fireRes" or kind == "coldRes" or kind == "lightRes" or kind == "allRes" or kind == "chaosRes" then return "meta" end
	if kind == "str" or kind == "dex" or kind == "int" or kind == "allAttr" then return "meta" end
	if arch.usesCrit and (kind == "crit" or kind == "critDmg") then return "meta" end
	if kind == "manaLeech" or kind == "lifeLeech" then return "meta" end
	return ""
end

local function matchesSlotType(itemType, slotName)
	if not slotName or slotName == "" or slotName == "Any" then return true end
	if slotName:find("^Jewel") then return itemType == "Jewel" end
	if slotName == "1H Weapon" then
		local wi = data.weaponTypeInfo and data.weaponTypeInfo[itemType]
		return (wi and wi.oneHand == true) or itemType == "Sceptre"
	elseif slotName == "2H Weapon" then
		local wi = data.weaponTypeInfo and data.weaponTypeInfo[itemType]
		return (wi and wi.oneHand == false) or false
	elseif slotName == "Off-Hand" then
		return OFFHAND_ONLY_TYPES[itemType] == true
	end
	local map = SLOT_TO_BASE_TYPES[slotName]
	if map then return map[itemType] == true end
	if slotName == itemType then return true end
	if slotName:find("Weapon") then
		return (data.weaponTypeInfo and data.weaponTypeInfo[itemType] ~= nil)
			or itemType == "Sceptre" or OFFHAND_ONLY_TYPES[itemType] == true
	end
	return true
end

local function resolveTargetSlotForFilter(slotFilter, itemType, primarySlot, weaponSet)
	if slotFilter and slotFilter ~= "" and slotFilter ~= "Any" and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots[slotFilter] then
		if slotFilter == "Weapon 1" or slotFilter == "Weapon 2" then
			return activeSlotKey(slotFilter, weaponSet)
		end
		return slotFilter
	end
	if primarySlot and primarySlot ~= "" and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots[primarySlot] then
		return activeSlotKey(primarySlot, weaponSet)
	end
	local f = tostring(slotFilter or itemType or "")
	if f == "Ring" then return "Ring 1"
	elseif f == "Flask" then return "Flask 1"
	elseif f == "Charm" then return "Charm 1"
	elseif OFFHAND_ONLY_TYPES[f] or f == "Off-Hand" or OFFHAND_ONLY_TYPES[itemType or ""] then
		return activeSlotKey("Weapon 2", weaponSet)
	elseif (data.weaponTypeInfo and (data.weaponTypeInfo[f] or data.weaponTypeInfo[itemType or ""])) or f == "Sceptre" or itemType == "Sceptre" or f == "1H Weapon" or f == "2H Weapon" then
		return activeSlotKey("Weapon 1", weaponSet)
	elseif build.itemsTab and build.itemsTab.slots and build.itemsTab.slots[f] then
		return f
	end
	return activeSlotKey("Weapon 1", weaponSet)
end

local function findGemDataByNameOrId(gemName, gemId)
	if gemId and gemId ~= "" then
		for _, g in pairs(data.gems or {}) do
			if g.id == gemId or g.gameId == gemId then return g end
		end
	end
	local lower = tostring(gemName or ""):lower()
	for _, g in pairs(data.gems or {}) do
		if (g.name and g.name:lower() == lower) then return g end
	end
	return nil
end

local function resolveSafeGemLevel(gemData)
	local ge = gemData and gemData.grantedEffect
	if not (ge and type(ge.levels) == "table" and #ge.levels > 0) then
		return 1
	end
	-- Levels above the natural maximum only come from gear
	local maxLvl = math.min(#ge.levels, num(gemData.naturalMaxLevel) > 0 and gemData.naturalMaxLevel or #ge.levels)
	local charLvl = math.max(1, num(build and build.characterLevel or 1))
	local out = build and build.calcsTab and build.calcsTab.mainOutput or {}
	local curStr, curDex, curInt = num(out.Str), num(out.Dex), num(out.Int)
	local hasAttrs = (curStr > 0 or curDex > 0 or curInt > 0)
	local bestByLevel = 1
	local bestByBoth = nil
	for lvl = 1, maxLvl do
		local ld = ge.levels[lvl]
		local reqLvl = ld and num(ld.levelRequirement) or 1
		if reqLvl <= charLvl then
			bestByLevel = lvl
			if hasAttrs then
				local rStr = (gemData.reqStr and gemData.reqStr > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, gemData.reqStr, ge.support == true) or 0
				local rDex = (gemData.reqDex and gemData.reqDex > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, gemData.reqDex, ge.support == true) or 0
				local rInt = (gemData.reqInt and gemData.reqInt > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, gemData.reqInt, ge.support == true) or 0
				if rStr <= curStr and rDex <= curDex and rInt <= curInt then
					bestByBoth = lvl
				end
			end
		end
	end
	return bestByBoth or bestByLevel
end

local function newGemInstance(gemData, level, quality)
	local ge = gemData.grantedEffect
	local maxLvl = (ge and ge.levels and #ge.levels) or 20
	local chosenLevel = (level ~= nil and tonumber(level) ~= nil) and tonumber(level) or resolveSafeGemLevel(gemData)
	local lvl = math.max(1, math.min(maxLvl, math.floor(chosenLevel)))
	local qual = math.max(0, math.min(23, math.floor(tonumber(quality) or 0)))
	return {
		gemId = gemData.id,
		gemData = gemData,
		grantedEffect = ge,
		nameSpec = gemData.name,
		level = lvl,
		quality = qual,
		count = 1,
		enabled = true,
		enableGlobal1 = true,
		enableGlobal2 = true,
		skillId = ge and ge.id or nil,
		variantId = gemData.variantId,
	}
end

local function findActiveSkillForGroup(grp)
	local mainEnv = build.calcsTab and build.calcsTab.mainEnv
	local list = mainEnv and mainEnv.player and mainEnv.player.activeSkillList or {}
	for _, as in ipairs(list) do
		if as.socketGroup == grp then
			return as
		end
	end
	-- Fallback match by first active gem name
	for _, gm in ipairs(grp.gemList or {}) do
		local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
		if ge and not ge.support then
			local targetName = (gm.nameSpec or ge.name or ""):lower()
			for _, as in ipairs(list) do
				local age = as.activeEffect and as.activeEffect.grantedEffect
				if age and (age.name or ""):lower() == targetName then
					return as
				end
			end
		end
	end
	return nil
end

local function buildCleanItemText(opts)
	local rarity = tostring(opts.rarity or "RARE"):upper()
	local name = stripColorCodes(tostring(opts.name or "Crafted Item"))
	local baseName = stripColorCodes(tostring(opts.baseName or ""))
	if baseName == "" then error("Missing baseName for crafted item") end
	local lines = {}
	lines[#lines + 1] = "Rarity: " .. rarity
	if rarity == "RARE" or rarity == "UNIQUE" then
		lines[#lines + 1] = name
	end
	lines[#lines + 1] = baseName
	local qual = math.max(0, math.min(30, math.floor(tonumber(opts.quality) or 20)))
	if qual > 0 then
		lines[#lines + 1] = "Quality: " .. qual
	end
	local sockets = math.max(0, math.min(6, math.floor(tonumber(opts.sockets) or 0)))
	if sockets > 0 then
		local sockParts = {}
		for _ = 1, sockets do sockParts[#sockParts + 1] = "S" end
		lines[#lines + 1] = "Sockets: " .. table.concat(sockParts, " ")
	end
	local ilvl = math.max(1, math.min(100, math.floor(tonumber(opts.itemLevel) or 82)))
	lines[#lines + 1] = "Item Level: " .. ilvl
	local rollPct = tonumber(opts.rollPct) or 50
	local enchants = {}
	if opts.anointName and tostring(opts.anointName) ~= "" then
		local cleanAnoint = stripColorCodes(tostring(opts.anointName))
		if not cleanAnoint:find("^Allocates ") then
			cleanAnoint = "Allocates " .. cleanAnoint
		end
		enchants[#enchants + 1] = "{enchant}" .. cleanAnoint
	end
	local runeLines = {}
	for _, rl in ipairs(opts.runeLines or {}) do
		local c = interpolateModRanges(rl, rollPct)
		if c ~= "" then
			runeLines[#runeLines + 1] = "{rune}" .. c
		end
	end
	local impls = {}
	for _, il in ipairs(opts.implicitLines or {}) do
		local c = interpolateModRanges(il, rollPct)
		if c ~= "" then impls[#impls + 1] = c end
	end
	if opts.corruptionLine and tostring(opts.corruptionLine) ~= "" then
		local c = interpolateModRanges(opts.corruptionLine, rollPct)
		if c ~= "" then impls[#impls + 1] = "{corrupted}" .. c end
	end
	lines[#lines + 1] = "Implicits: " .. tostring(#impls + #enchants + #runeLines)
	for _, l in ipairs(enchants) do lines[#lines + 1] = l end
	for _, l in ipairs(runeLines) do lines[#lines + 1] = l end
	for _, l in ipairs(impls) do lines[#lines + 1] = l end
	for _, pl in ipairs(opts.prefixes or {}) do
		local c = interpolateModRanges(pl, rollPct)
		if c ~= "" then lines[#lines + 1] = c end
	end
	for _, sl in ipairs(opts.suffixes or {}) do
		local c = interpolateModRanges(sl, rollPct)
		if c ~= "" then lines[#lines + 1] = c end
	end
	if opts.corrupted == true then
		lines[#lines + 1] = "Corrupted"
	end
	return table.concat(lines, "\n")
end

local function extractPartyState()
	local pt = build.partyTab
	if not pt or not pt.controls then
		return {
			partyMemberStats = "",
			auras = "",
			curses = "",
			warcries = "",
			links = "",
			enemyCond = "",
			enemyMods = "",
			appendNotReplace = false,
		}
	end
	return {
		partyMemberStats = pt.controls.editPartyMemberStats and pt.controls.editPartyMemberStats.buf or "",
		auras = pt.controls.editAuras and pt.controls.editAuras.buf or "",
		curses = pt.controls.editCurses and pt.controls.editCurses.buf or "",
		warcries = pt.controls.editWarcries and pt.controls.editWarcries.buf or "",
		links = pt.controls.editLinks and pt.controls.editLinks.buf or "",
		enemyCond = pt.controls.enemyCond and pt.controls.enemyCond.buf or "",
		enemyMods = pt.controls.enemyMods and pt.controls.enemyMods.buf or "",
		appendNotReplace = (pt.controls.appendNotReplace and pt.controls.appendNotReplace.state == true) or false,
	}
end

local function applyPartyState(state)
	local pt = build.partyTab
	if not pt or not pt.controls then error("Party tab unavailable") end
	local actor = pt.actor or {}
	-- Re-initialize clean party mod containers before reparsing
	actor.Aura = new("ModList"):ModList()
	actor.Curse = new("ModList"):ModList()
	actor.Warcry = new("ModList"):ModList()
	actor.Link = new("ModList"):ModList()
	actor.modDB = new("ModDB"):ModDB()
	actor.output = {}
	pt.enemyModList = new("ModList"):ModList()

	local function setAndParse(ctrl, text, listObj, buffType, label)
		local val = tostring(text or "")
		if ctrl and ctrl.SetText then ctrl:SetText(val) end
		if val ~= "" then
			pcall(function() pt:ParseBuffs(listObj, val, buffType, label) end)
		end
	end
	setAndParse(pt.controls.editPartyMemberStats, state.partyMemberStats, actor.modDB, "PartyMemberStats", actor.output)
	setAndParse(pt.controls.editAuras, state.auras, actor.Aura, "Aura", pt.controls.simpleAuras)
	setAndParse(pt.controls.editCurses, state.curses, actor.Curse, "Curse", pt.controls.simpleCurses)
	setAndParse(pt.controls.editWarcries, state.warcries, actor.Warcry, "Warcry", pt.controls.simpleWarcries)
	setAndParse(pt.controls.editLinks, state.links, actor.Link, "Link", pt.controls.simpleLinks)
	setAndParse(pt.controls.enemyCond, state.enemyCond, pt.enemyModList, "EnemyConditions", nil)
	setAndParse(pt.controls.enemyMods, state.enemyMods, pt.enemyModList, "EnemyMods", pt.controls.simpleEnemyMods)
	if pt.controls.appendNotReplace and state.appendNotReplace ~= nil then
		pt.controls.appendNotReplace.state = (state.appendNotReplace == true)
	end
	pt.modFlag = true
end

local function findFirstBaseOfType(targetType)
	if not (data and data.itemBases) then return nil end
	local bestName, bestLvl = nil, -math.huge
	for _, binfo in pairs(data.itemBases) do
		if type(binfo) == "table" and binfo.type == targetType and not binfo.hidden and not (binfo.tags and binfo.tags.not_for_sale) and type(binfo.name) == "string" and binfo.name ~= "" then
			local reqLvl = (binfo.req and tonumber(binfo.req.level)) or 0
			-- Bases above the character's level rank below every usable one
			if reqLvl > num(build.characterLevel) then reqLvl = -reqLvl end
			if reqLvl > bestLvl or (reqLvl == bestLvl and (bestName == nil or binfo.name < bestName)) then
				bestLvl = reqLvl
				bestName = binfo.name
			end
		end
	end
	return bestName
end

local function makeTradeBaseText(slotName)
	local slotCtrl = build.itemsTab.slots and build.itemsTab.slots[slotName]
	local itemId = slotCtrl and slotCtrl.selItemId or 0
	local cur = itemId > 0 and build.itemsTab.items[itemId] or nil
	if cur and cur.baseName and cur.baseName ~= "" then
		return cur.baseName
	end

	if slotName:find("^Weapon 1") then
		-- The main skill decides first (B09): spells want a wand or staff, minions a sceptre
		local kind = CraftHelpers.detectBuildArchetype().primaryKind
		local wanted = kind == "spell" and { "Wand", "Staff" } or kind == "minion" and { "Sceptre", "Wand", "Staff" } or nil
		for _, alt in ipairs({ "Weapon 1", "Weapon 1 Swap", "Weapon 1 Set 3" }) do
			local sc = build.itemsTab.slots and build.itemsTab.slots[alt]
			local it = sc and num(sc.selItemId) > 0 and build.itemsTab.items[sc.selItemId] or nil
			if it and it.baseName and it.baseName ~= "" and (not wanted or isValueInArray(wanted, it.base and it.base.type)) then
				return it.baseName
			end
		end
		if wanted then
			return findFirstBaseOfType(wanted[1]) or "Gold Ring"
		end
		local gi = math.floor(tonumber(build.mainSocketGroup or 1))
		local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
		local as = grp and findActiveSkillForGroup(grp) or nil
		local ge = as and as.activeEffect and as.activeEffect.grantedEffect or nil
		local usable = {}
		for wType, ok in pairs(ge and type(ge.weaponTypes) == "table" and ge.weaponTypes or {}) do
			if ok and wType ~= "None" then usable[#usable + 1] = wType end
		end
		-- Fixed order, two-handed weapons first, so the same build always gets the same search
		table.sort(usable, function(x, y) return x > y end)
		for _, wType in ipairs(usable) do
			local found = findFirstBaseOfType(wType)
			if found then return found end
		end
		return findFirstBaseOfType("Two Hand Sword") or findFirstBaseOfType("One Hand Sword") or "Gold Ring"
	elseif slotName:find("^Weapon 2") then
		for _, alt in ipairs({ "Weapon 2", "Weapon 2 Swap", "Weapon 2 Set 3" }) do
			local sc = build.itemsTab.slots and build.itemsTab.slots[alt]
			local it = sc and num(sc.selItemId) > 0 and build.itemsTab.items[sc.selItemId] or nil
			if it and it.baseName and it.baseName ~= "" then
				return it.baseName
			end
		end
		local mainAlt = slotName:gsub("^Weapon 2", "Weapon 1")
		local msc = (build.itemsTab.slots and build.itemsTab.slots[mainAlt]) or (build.itemsTab.slots and build.itemsTab.slots["Weapon 1"])
		local mit = msc and num(msc.selItemId) > 0 and build.itemsTab.items[msc.selItemId] or nil
		local mType = mit and ((mit.base and mit.base.type) or mit.type) or ""
		if mType == "Bow" then
			return findFirstBaseOfType("Quiver") or "Gold Ring"
		elseif mType == "Wand" or mType == "Sceptre" or (mType == "" and CraftHelpers.detectBuildArchetype().primaryKind == "spell") then
			return findFirstBaseOfType("Focus") or findFirstBaseOfType("Shield") or "Gold Ring"
		end
		return findFirstBaseOfType("Shield") or findFirstBaseOfType("Buckler") or "Gold Ring"
	end

	local fallbacks = {
		["Helmet"] = "Viper Cap",
		["Body Armour"] = "Waxed Jacket",
		["Gloves"] = "Gauze Wraps",
		["Boots"] = "Laced Boots",
		["Amulet"] = "Crimson Amulet",
		["Ring 1"] = "Gold Ring",
		["Ring 2"] = "Gold Ring",
		["Belt"] = "Rawhide Belt",
	}
	return fallbacks[slotName] or "Gold Ring"
end

local function collectUnrecognizedModLines(it)
	local unknown = {}
	if not it then return unknown end
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		for _, m in ipairs(it[listName] or {}) do
			local ln = m and stripColorCodes(tostring(m.line or "")) or ""
			if ln ~= "" and (type(m.modList) ~= "table" or #m.modList == 0) then
				if not ln:find("^Bonded:") and not ln:find("^Allocates ") then
					unknown[#unknown + 1] = ln
				end
			end
		end
	end
	return unknown
end

-- Parses full PoE 2 Ctrl+C / Alt+Ctrl+C / PoB item blocks OR bare stat lines copied off pathofexile.com/trade2
local function parseOrWrapItemText(rawText, slotName)
	local okDirect, directItem = pcall(function() return new("Item"):Item(rawText) end)
	if okDirect and directItem and directItem.base then
		return directItem, (directItem.raw or rawText), false, collectUnrecognizedModLines(directItem)
	end

	local targetSlot = (slotName and slotName ~= "") and slotName or "Helmet"
	local rawLines = {}
	for ln in tostring(rawText):gsub("\r\n", "\n"):gsub("\r", "\n"):gmatch("[^\n]+") do
		local trimmed = ln:match("^%s*(.-)%s*$") or ""
		if trimmed ~= "" then
			rawLines[#rawLines + 1] = trimmed
		end
	end
	if #rawLines == 0 then
		error("Could not parse item text. Paste an in-game item (Ctrl+C), Trade2 Copy Item, or one stat modifier per line (e.g. +120 to maximum Life).")
	end

	local detectedBase = nil
	local detectedBaseIdx = nil
	local itemBases = data and data.itemBases or {}
	local function findBaseByName(name)
		if data and data.getItemBase then
			local b = data.getItemBase(name)
			if b then return b.name or name end
		end
		if itemBases[name] then return name end
		for _, bi in pairs(itemBases) do
			if type(bi) == "table" and bi.name == name then return bi.name end
		end
		return nil
	end
	for idx, ln in ipairs(rawLines) do
		local found = findBaseByName(ln)
		if found then
			detectedBase = found
			detectedBaseIdx = idx
			break
		end
	end

	local qualNum = nil
	local ilvlNum = nil
	local lvlReqNum, strReqNum, dexReqNum, intReqNum = nil, nil, nil, nil
	local sockStr = nil
	local isCorrupted = false
	local runeOrImpl = {}
	local explicitLines = {}
	local customTitle = nil

	for idx, ln in ipairs(rawLines) do
		if idx == detectedBaseIdx then
			-- already captured as base
		elseif ln:match("^%-+$")
			or ln:match("^Unidentified$")
			or ln:match("^Verified$")
			or ln:match("^Whisper$")
			or ln:match("^Direct Whisper$")
			or ln:match("^Note:")
			or ln:match("^~b/o")
			or ln:match("^~price")
			or ln:match("^Item Class:")
			or ln:match("^Rarity:")
			or ln:match("^%{%s*Prefix")
			or ln:match("^%{%s*Suffix")
			or ln:match("^%{%s*Implicit")
			or ln:match("^listed%s+")
			or ln:match("^%d+[smhd]%s+ago$")
		then
			-- skip Trade2 webpage / tooltip framing noise
		elseif ln == "Corrupted" then
			isCorrupted = true
		elseif ln:match("^Quality:%s*%+?(%d+)") then
			qualNum = tonumber(ln:match("^Quality:%s*%+?(%d+)"))
		elseif ln:match("^Item Level:%s*(%d+)") then
			ilvlNum = tonumber(ln:match("^Item Level:%s*(%d+)"))
		elseif ln:match("^Sockets:%s*(.+)$") then
			sockStr = ln:match("^Sockets:%s*(.+)$")
		elseif ln:match("^LevelReq:%s*(%d+)") then
			lvlReqNum = tonumber(ln:match("^LevelReq:%s*(%d+)"))
		elseif ln:match("^Requires:?") then
			local lr = ln:match("Level%s+(%d+)")
			local sr = ln:match("(%d+)%s*%b()%s*Str") or ln:match("(%d+)%s+Str")
			local dr = ln:match("(%d+)%s*%b()%s*Dex") or ln:match("(%d+)%s+Dex")
			local ir = ln:match("(%d+)%s*%b()%s*Int") or ln:match("(%d+)%s+Int")
			if lr then lvlReqNum = tonumber(lr) end
			if sr then strReqNum = tonumber(sr) end
			if dr then dexReqNum = tonumber(dr) end
			if ir then intReqNum = tonumber(ir) end
		elseif ln:match("^Armour:%s*%d+") or ln:match("^Evasion Rating:%s*%d+") or ln:match("^Energy Shield:%s*%d+") or ln:match("^Block chance:%s*%d+") then
			-- local defence header lines on Trade2 DOM; base item computes local defences from base + mods
		else
			-- Normalize inline tier roll ranges like "+237(225-250) to maximum Life" -> "+237 to maximum Life"
			local cleaned = ln:gsub("(%d+)%(%d+%-%d+%)", "%1")
			cleaned = cleaned:gsub("^%[rune%]%s*", "{rune}"):gsub("^%(rune%)%s*", "{rune}")
			cleaned = cleaned:gsub("^%[enchant%]%s*", "{enchant}"):gsub("^%(enchant%)%s*", "{enchant}")
			cleaned = cleaned:gsub("%s*%(rune%)%s*$", ""):gsub("%s*%(implicit%)%s*$", ""):gsub("%s*%(enchant%)%s*$", "")
			if ln:find("%(rune%)") and not cleaned:find("^%{rune%}") then
				cleaned = "{rune}" .. cleaned
			elseif ln:find("%(enchant%)") and not cleaned:find("^%{enchant%}") then
				cleaned = "{enchant}" .. cleaned
			end

			if idx == 1 and detectedBaseIdx == 2 and not cleaned:find("%d") then
				customTitle = stripColorCodes(cleaned)
			elseif cleaned:find("^%{rune%}") or cleaned:find("^%{enchant%}") or ln:find("%(implicit%)") then
				runeOrImpl[#runeOrImpl + 1] = cleaned
			else
				explicitLines[#explicitLines + 1] = cleaned
			end
		end
	end

	local finalBase = detectedBase or makeTradeBaseText(targetSlot)
	local header = {
		"Rarity: RARE",
		customTitle or "Marketplace Candidate",
		finalBase,
	}
	if qualNum and qualNum > 0 then
		header[#header + 1] = "Quality: " .. tostring(qualNum)
	end
	if sockStr and sockStr ~= "" then
		header[#header + 1] = "Sockets: " .. sockStr
	elseif #runeOrImpl > 0 then
		local sp = {}
		for _ = 1, #runeOrImpl do sp[#sp + 1] = "S" end
		header[#header + 1] = "Sockets: " .. table.concat(sp, " ")
	end
	if lvlReqNum and lvlReqNum > 0 then
		header[#header + 1] = "LevelReq: " .. tostring(lvlReqNum)
	end
	header[#header + 1] = "Item Level: " .. tostring(ilvlNum or 82)
	header[#header + 1] = "Implicits: " .. tostring(#runeOrImpl)
	for _, rl in ipairs(runeOrImpl) do header[#header + 1] = rl end
	for _, el in ipairs(explicitLines) do header[#header + 1] = el end
	if isCorrupted then header[#header + 1] = "Corrupted" end

	local wrappedText = table.concat(header, "\n")
	local okWrap, wrappedItem = pcall(function() return new("Item"):Item(wrappedText) end)
	if not okWrap or not wrappedItem or not wrappedItem.base then
		error("Could not parse item text. Include 'Item Class:', 'Rarity:', or paste valid PoE 2 stat lines.")
	end

	-- Apply explicit attribute/level requirement overrides if copied from a Trade2 listing line
	wrappedItem.requirements = wrappedItem.requirements or {}
	if lvlReqNum and lvlReqNum > num(wrappedItem.requirements.level) then
		wrappedItem.requirements.level = lvlReqNum
	end
	if strReqNum and strReqNum > num(wrappedItem.requirements.str) then
		wrappedItem.requirements.str = strReqNum
	end
	if dexReqNum and dexReqNum > num(wrappedItem.requirements.dex) then
		wrappedItem.requirements.dex = dexReqNum
	end
	if intReqNum and intReqNum > num(wrappedItem.requirements.int) then
		wrappedItem.requirements.int = intReqNum
	end

	local recognizedMods = 0
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		for _, m in ipairs(wrappedItem[listName] or {}) do
			if type(m.modList) == "table" and #m.modList > 0 then
				recognizedMods = recognizedMods + 1
			end
		end
	end
	if recognizedMods == 0 and not detectedBase then
		error("Could not recognize any PoE 2 item modifiers. Paste an in-game item (Ctrl+C) or stat lines like '+120 to maximum Life'.")
	end

	return wrappedItem, wrappedText, true, collectUnrecognizedModLines(wrappedItem)
end

-- Computes side-by-side slot comparison metadata: currently equipped item summary + unmet requirement / Spirit / mana warnings
local function buildSlotComparisonMeta(candItem, slotName, baseOut, newOut)
	local slotCtrl = build.itemsTab and build.itemsTab.slots and build.itemsTab.slots[slotName]
	local curId = slotCtrl and num(slotCtrl.selItemId) or 0
	local curItem = curId > 0 and build.itemsTab.items[curId] or nil
	local equippedSummary = itemSummary(curItem)

	local reqWarnings = {}
	local charLvl = num(build.characterLevel or 1)
	local oldStr = math.floor(num(baseOut and baseOut.Str) + 0.5)
	local oldDex = math.floor(num(baseOut and baseOut.Dex) + 0.5)
	local oldInt = math.floor(num(baseOut and baseOut.Int) + 0.5)
	local newStr = math.floor(num(newOut and newOut.Str) + 0.5)
	local newDex = math.floor(num(newOut and newOut.Dex) + 0.5)
	local newInt = math.floor(num(newOut and newOut.Int) + 0.5)

	local creq = (candItem and candItem.requirements) or {}
	local reqLvl = num(creq.level)
	local reqStr = num(creq.str)
	local reqDex = num(creq.dex)
	local reqInt = num(creq.int)

	if reqLvl > charLvl then
		reqWarnings[#reqWarnings + 1] = string.format("Requires Level %d (your character is Level %d)", reqLvl, charLvl)
	end
	if reqStr > newStr then
		reqWarnings[#reqWarnings + 1] = string.format("Requires %d STR (you will have %d STR after equipping)", reqStr, newStr)
	end
	if reqDex > newDex then
		reqWarnings[#reqWarnings + 1] = string.format("Requires %d DEX (you will have %d DEX after equipping)", reqDex, newDex)
	end
	if reqInt > newInt then
		reqWarnings[#reqWarnings + 1] = string.format("Requires %d INT (you will have %d INT after equipping)", reqInt, newInt)
	end

	-- B10: Red Spirit shortfall warning when equipping leaves negative free Spirit
	local newSpiritUnres = num(newOut and newOut.SpiritUnreserved)
	local newSpiritMax = num(newOut and newOut.Spirit)
	if newSpiritUnres < 0 then
		reqWarnings[#reqWarnings + 1] = string.format(
			"Spirit would be %d short (%d / %d) — one or more Spirit buffs would turn off",
			math.abs(math.floor(newSpiritUnres)),
			math.floor(newSpiritUnres),
			math.floor(newSpiritMax)
		)
	end

	-- B10/B14: Mana sustain break check (includes Mana Leech + Regen)
	local oldManaCost = num(baseOut and baseOut.ManaPerSecondCost)
	local oldManaRec = num(baseOut and baseOut.ManaRegenRecovery) + gainOf(baseOut, "Mana")
	local newManaCost = num(newOut and newOut.ManaPerSecondCost)
	local newManaRec = num(newOut and newOut.ManaRegenRecovery) + gainOf(newOut, "Mana")
	if newManaCost > 0 and oldManaRec >= oldManaCost * 0.9 and newManaCost > newManaRec * 1.25 then
		reqWarnings[#reqWarnings + 1] = string.format(
			"Mana sustain drops below cost (%.1f/s spend vs %.1f/s regen+leech)",
			newManaCost,
			newManaRec
		)
	end

	-- Check if losing STR/DEX/INT from the old item newly breaks any other currently equipped gear piece
	local wsCount = getWeaponSetCount()
	for _, otherSlot in ipairs(getDisplaySlots(wsCount)) do
		if otherSlot ~= slotName and not otherSlot:find("Swap") and not otherSlot:find("Set 3") then
			local osc = build.itemsTab.slots and build.itemsTab.slots[otherSlot]
			local oid = osc and num(osc.selItemId) or 0
			local oit = oid > 0 and build.itemsTab.items[oid] or nil
			if oit and oit.requirements then
				local oName = stripColorCodes(oit.name or oit.baseName or otherSlot)
				local oStr = num(oit.requirements.str)
				local oDex = num(oit.requirements.dex)
				local oInt = num(oit.requirements.int)
				if oldStr >= oStr and newStr < oStr then
					reqWarnings[#reqWarnings + 1] = string.format("Drops STR to %d — %s (%s) requires %d STR", newStr, otherSlot, oName, oStr)
				end
				if oldDex >= oDex and newDex < oDex then
					reqWarnings[#reqWarnings + 1] = string.format("Drops DEX to %d — %s (%s) requires %d DEX", newDex, otherSlot, oName, oDex)
				end
				if oldInt >= oInt and newInt < oInt then
					reqWarnings[#reqWarnings + 1] = string.format("Drops INT to %d — %s (%s) requires %d INT", newInt, otherSlot, oName, oInt)
				end
			end
		end
	end

	return equippedSummary, reqWarnings
end

-- When an imported character or build defaults to a 0-DPS buff/utility skill or mismatched weapon set,
-- automatically pick the highest-DPS active damaging skill group without touching builds that already have >0 DPS.
local function autoSelectBestMainSkill()
	local out = build.calcsTab and build.calcsTab.mainOutput or {}
	local curDps = dpsOf(out)
	local groups = (build.skillsTab and build.skillsTab.socketGroupList) or {}
	if curDps > 0 or #groups <= 1 then
		return
	end
	if not (build.calcsTab and build.calcsTab.calcs and build.calcsTab.calcs.buildOutput) then
		return
	end

	local prevMain = num(build.mainSocketGroup or 1)
	local prevCalcsSkill = build.calcsTab.input and build.calcsTab.input.skill_number or prevMain
	local prevWs = (build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
	local wsCount = getWeaponSetCount()

	local bestGi = prevMain
	local bestWs = prevWs
	local bestDps = 0

	local function evalCurrentSet(ws)
		if build.itemsTab and build.itemsTab.activeItemSet then
			build.itemsTab.activeItemSet.weaponSet = ws
		end
		for gi, grp in ipairs(groups) do
			if grp.enabled ~= false then
				build.mainSocketGroup = gi
				if build.calcsTab.input then
					build.calcsTab.input.skill_number = gi
				end
				local okRun, env = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
				local pOut = (okRun and env and env.player and env.player.output) or nil
				if pOut then
					local d = dpsOf(pOut)
					if d > bestDps then
						bestDps = d
						bestGi = gi
						bestWs = ws
					end
				end
			end
		end
	end

	-- Pass 1: evaluate all enabled groups on current weapon set
	evalCurrentSet(prevWs)
	-- Pass 2: if still 0 DPS across all groups, also probe alternate weapon sets (1..wsCount)
	if bestDps <= 0 then
		for ws = 1, wsCount do
			if ws ~= prevWs then
				evalCurrentSet(ws)
			end
		end
	end

	if bestDps > 0 then
		build.mainSocketGroup = bestGi
		if build.calcsTab.input then
			build.calcsTab.input.skill_number = bestGi
		end
		if build.itemsTab and build.itemsTab.activeItemSet then
			build.itemsTab.activeItemSet.weaponSet = bestWs
		end
		runRecalc()
	else
		build.mainSocketGroup = prevMain
		if build.calcsTab.input then
			build.calcsTab.input.skill_number = prevCalcsSkill
		end
		if build.itemsTab and build.itemsTab.activeItemSet then
			build.itemsTab.activeItemSet.weaponSet = prevWs
		end
		runRecalc()
	end
end

-- Nodes that a real refund of `node` removes (B30). PoB 2 prunes weapon-set and orphaned nodes only while
-- it rebuilds the tree, so the refund is really done on the spec and then put back.
local function refundedNodes(node)
	local spec = build.spec
	local before = {}
	for id, n in pairs(spec.allocNodes) do before[id] = n end
	local state = spec:CreateUndoState()
	local jewels = copyTable(spec.jewels, true)
	local ok, err = pcall(function() spec:DeallocNode(node) end)
	local removed = {}
	for id in pairs(before) do
		if not spec.allocNodes[id] then removed[#removed + 1] = id end
	end
	spec:RestoreUndoState(state)
	spec.jewels = jewels
	spec:BuildAllDependsAndPaths()
	if not ok then error(err) end
	table.sort(removed)
	return removed
end

local function isStartNode(node)
	return node.type == "ClassStart" or node.type == "AscendClassStart"
end

-- Allocates a passive and everything on the way to it, picking travel attributes the build needs
local function allocPassive(node)
	local newlyAllocAttrs = {}
	for _, pn in ipairs(node.path or {}) do
		if pn and not pn.alloc and pn.isAttribute then
			newlyAllocAttrs[#newlyAllocAttrs + 1] = pn.id
		end
	end
	build.spec:AllocNode(node)
	-- B13: Choose travel attributes that clear unmet STR/DEX/INT deficits first, else main skill's primary attribute
	if #newlyAllocAttrs > 0 and build.spec.SwitchAttributeNode and build.spec.GetAttributeIndexForNodeId then
		local out = (build.calcsTab and build.calcsTab.mainOutput) or {}
		local strDef = math.max(0, num(out.ReqStr) - num(out.Str))
		local dexDef = math.max(0, num(out.ReqDex) - num(out.Dex))
		local intDef = math.max(0, num(out.ReqInt) - num(out.Int))
		-- Fallback preference from active main skill gem or class primary attribute
		local fallbackAttr = "Strength"
		local clsName = (build.spec.curClass and build.spec.curClass.name) or ""
		if clsName == "Witch" or clsName == "Sorceress" then fallbackAttr = "Intelligence"
		elseif clsName == "Ranger" or clsName == "Huntress" or clsName == "Monk" or clsName == "Shadow" then fallbackAttr = "Dexterity" end
		local gi = math.floor(tonumber(build.mainSocketGroup or 1))
		local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
		if grp and grp.gemList then
			for _, gm in ipairs(grp.gemList) do
				local gd = gm.gemData
				local ge = gm.grantedEffect or (gd and gd.grantedEffect)
				if gd and ge and not ge.support then
					local rs, rd, ri = num(gd.reqStr), num(gd.reqDex), num(gd.reqInt)
					if ri > rs and ri >= rd then fallbackAttr = "Intelligence"
					elseif rd > rs and rd >= ri then fallbackAttr = "Dexterity"
					elseif rs > 0 then fallbackAttr = "Strength" end
					break
				end
			end
		end
		local anySwitched = false
		for _, nid in ipairs(newlyAllocAttrs) do
			local choice = fallbackAttr
			if strDef > 0 or dexDef > 0 or intDef > 0 then
				if intDef >= strDef and intDef >= dexDef then
					choice = "Intelligence"
					intDef = math.max(0, intDef - 5)
				elseif dexDef >= strDef and dexDef >= intDef then
					choice = "Dexterity"
					dexDef = math.max(0, dexDef - 5)
				else
					choice = "Strength"
					strDef = math.max(0, strDef - 5)
				end
			end
			local aIdx = build.spec:GetAttributeIndexForNodeId(nid, choice)
			if aIdx and aIdx > 0 then
				pcall(function()
					build.spec:SwitchAttributeNode(nid, aIdx)
					local tn = build.spec.nodes[nid]
					if tn and build.spec.hashOverrides and build.spec.hashOverrides[nid] then
						build.spec:ReplaceNode(tn, build.spec.hashOverrides[nid])
					end
					anySwitched = true
				end)
			end
		end
		if anySwitched and build.spec.BuildAllDependsAndPaths then
			pcall(function() build.spec:BuildAllDependsAndPaths() end)
		end
	end
end

-- Unallocated notables and keystones within maxDepth points of the tree, nearest first
local function reachableNotables(maxDepth)
	local ascName = build.spec.curAscendClass and build.spec.curAscendClass.name or ""
	local usedPassives, ascUsed = build.spec:CountAllocNodes()
	local ascMax = num(build.maxAscendancyPoints or 8)
	if ascMax <= 0 then ascMax = 8 end
	local curAllocMode = num(build.spec.allocMode)
	local candidates = {}
	for nid, n in pairs(build.spec.nodes or {}) do
		if type(nid) == "number" and not n.alloc and n.path and #n.path >= 1 and #n.path <= maxDepth then
			local visible = true
			if n.variantRequirement and build.spec.IsNodeVariantVisible and not build.spec:IsNodeVariantVisible(n) then
				visible = false
			elseif type(n.unlockConstraint) == "table" and type(n.unlockConstraint.nodes) == "table" then
				for _, reqId in ipairs(n.unlockConstraint.nodes) do
					if not (build.spec.allocNodes and build.spec.allocNodes[reqId]) then
						visible = false
						break
					end
				end
			end
			if n.isOnlyWeaponSet and curAllocMode == 0 then
				visible = false
			end
			local isAsc = (n.ascendancyName ~= nil and n.ascendancyName ~= "")
			if isAsc and (n.ascendancyName ~= ascName or (num(ascUsed) + #n.path) > ascMax) then
				visible = false
			end
			if visible and (n.type == "Notable" or n.type == "Keystone") then
				candidates[#candidates + 1] = n
			end
		end
	end
	-- Deterministic sort by path length then node ID
	table.sort(candidates, function(a, b)
		if #a.path ~= #b.path then return #a.path < #b.path end
		return num(a.id) < num(b.id)
	end)
	return candidates
end

local function formatInt(n)
	local s = tostring(math.floor(num(n) + 0.5))
	return (s:reverse():gsub("(%d%d%d)", "%1,"):reverse():gsub("^(%-?),", "%1"))
end

local dispatch

-- ---------------------------------------------------------------------------
-- Survival Coach (F02) and Budget Planner (F03)
-- Every step is measured with PoB 2 on this exact build, and leaves out anything that breaks a guardrail.
-- ---------------------------------------------------------------------------
-- (the Upgrade table itself is declared above extractSkills)

Upgrade.HIT_TYPES = { "Physical", "Fire", "Cold", "Lightning", "Chaos" }

-- Passive points the character level gives but the tree does not use (same rules as PoB 2's EstimatePlayerProgress).
function Upgrade.unspentPoints()
	local used, _, _, _, w1, w2, w3 = build.spec:CountAllocNodes()
	local level = num(build.characterLevel)
	local extra = num(build.calcsTab.mainOutput and build.calcsTab.mainOutput.ExtraPoints)
	local shared = num(w1) + num(w2) + num(w3) - math.max(num(w1), num(w2), num(w3))
	return math.max(0, Upgrade.W.pointsAt(level) + extra + shared - num(used))
end

-- `heal`: Life and Energy Shield back per second while hitting, after what the skill costs. `tough`: eHP plus what heals back
-- in the time PoB's enemy needs to kill this character. Only for comparing builds: healing does not help against one big hit.
function Upgrade.measure(out)
	local hitType, hit
	for _, t in ipairs(Upgrade.HIT_TYPES) do
		local v = num(out[t .. "MaximumHitTaken"])
		if v > 0 and (not hit or v < hit) then hitType, hit = t, v end
	end
	local ehp = num(out.TotalEHP)
	local heal = num(out.LifeRegenRecovery) + num(out.EnergyShieldRegenRecovery) + gainOf(out, "Life") + gainOf(out, "EnergyShield") - num(out.LifePerSecondCost)
	local pool = num(out.LifeUnreserved) + num(out.EnergyShield)
	local tough = pool > 0 and ehp * (1 + math.max(0, heal) * num(out.EHPSurvivalTime) / pool) or ehp
	return { dps = dpsOf(out), minion = hitter(out) ~= out, ehp = ehp, tough = tough, heal = heal, hit = hit or 0, hitType = hitType or "" }
end

-- Positive only when the change helps the chosen goal
function Upgrade.score(goal, base, new)
	local dps, ehp, hit = pctDiff(new.dps, base.dps), pctDiff(new.tough, base.tough), pctDiff(new.hit, base.hit)
	if goal == "survive" then return hit + ehp * 0.25 + math.min(0, dps) * 0.5 end
	if goal == "damage" then return dps + math.min(0, hit) * 0.5 + math.min(0, ehp) * 0.25 end
	return dps * 0.5 + hit * 0.4 + ehp * 0.1
end

-- Guardrails: true when a change lowers a resistance that is not capped afterwards, overspends Spirit,
-- leaves attributes unmet or makes mana run dry (B10, B14).
function Upgrade.breaks(base, new, skipMana)
	for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
		local after = num(new[e .. "Resist"])
		if after < num(base[e .. "Resist"]) and after < resistMax(new, e) then return true end
	end
	local spirit = num(new.SpiritUnreserved)
	if spirit < 0 and spirit < num(base.SpiritUnreserved) then return true end
	for _, a in ipairs({ "Str", "Dex", "Int" }) do
		local short = num(new["Req" .. a]) - num(new[a])
		if short > 0 and short > num(base["Req" .. a]) - num(base[a]) then return true end
	end
	if skipMana then return false end
	if gainOf(base, "Mana") >= 1 and gainOf(new, "Mana") <= 0.1 then return true end
	local function manaGap(o) return num(o.ManaPerSecondCost) - num(o.ManaRegenRecovery) - gainOf(o, "Mana") end
	return manaGap(new) > math.max(0, manaGap(base)) * 1.05 + 0.01
end

function Upgrade.step(goal, baseOut, newOut, step)
	if not newOut or Upgrade.breaks(baseOut, newOut) then return nil end
	local base, new = Upgrade.measure(baseOut), Upgrade.measure(newOut)
	-- `wholeBefore` and `wholeAfter`: the damage of the whole build, when the plan was judged by it
	local a, b = copyTable(base), copyTable(new)
	if step.wholeAfter then a.dps, b.dps = step.wholeBefore, step.wholeAfter end
	step.score = Upgrade.score(goal, a, b)
	if step.score < 0.1 then return nil end
	step.before, step.after = base, new
	step.dpsPct, step.ehpPct, step.hitPct = pctDiff(new.dps, base.dps), pctDiff(new.ehp, base.ehp), pctDiff(new.hit, base.hit)
	return step
end

local function byScore(a, b)
	if a.score ~= b.score then return a.score > b.score end
	return a.id < b.id
end

function Upgrade.equipped()
	local ws = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
	local list = {}
	for _, baseSlot in ipairs(CORE_GEAR_SLOTS) do
		local key = activeSlotKey(baseSlot, ws)
		local ctrl = build.itemsTab.slots[key]
		if ctrl then
			list[#list + 1] = { slot = key, item = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId] or nil }
		end
	end
	return list
end

function Upgrade.clone(item)
	return new("Item"):Item(item:BuildRaw())
end

-- What each line of an item is worth to this build: the item with it against the item without it
function Upgrade.modValues(item, slot, calcFunc, withOut)
	local rows = {}
	if not item then return rows end
	local function add(line, change)
		local ok, out = pcall(function()
			local without = Upgrade.clone(item)
			change(without)
			without:BuildAndParseRaw()
			return calcFunc({ repSlotName = slot, repItem = without })
		end)
		if ok and out then
			rows[#rows + 1] = { line = stripColorCodes(line), dpsPct = pctDiff(dpsOf(withOut), dpsOf(out)), ehpPct = pctDiff(num(withOut.TotalEHP), num(out.TotalEHP)) }
		end
	end
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		local list = item[listName] or {}
		if listName == "runeModLines" and #list > 0 and #(item.runes or {}) > 0 then
			-- PoB makes these lines from the sockets, so they only come out together
			local lines = {}
			for _, m in ipairs(list) do lines[#lines + 1] = itemLib.formatModLine(m) or m.line end
			add("Runes: " .. table.concat(lines, ", "), function(without) without.runes = {} end)
		else
			for i, m in ipairs(list) do
				local shown = not (type(m.variantList) == "table" and item.variant) or m.variantList[item.variant] == true
				if shown and m.line and type(m.modList) == "table" and #m.modList > 0 then
					add(itemLib.formatModLine(m) or m.line, function(without) table.remove(without[listName], i) end)
				end
			end
		end
	end
	return rows
end

-- How much weapon DPS a rare needs to equal the weapon in use, for each number of + skill levels it could have.
-- Weapon DPS alone misleads: skill levels, leech and the like on the current weapon are not in it.
function Upgrade.weaponTargets(slot, baseName, tags, calcFunc, want, kind)
	local word = ({ melee = "melee", bow = "projectile", crossbow = "projectile" })[kind]
	if not word or want <= 0 then return {} end
	local top, line = 0, nil
	for _, m in pairs(data.itemMods.Item) do
		if type(m) == "table" and m[1] and m.source == nil and (m.type == "Prefix" or m.type == "Suffix") and CraftHelpers.canModSpawnOnTags(m, tags) then
			local n = m[1]:lower():match("^%+(%d+) to level of all " .. word .. " skills$")
			if n and tonumber(n) > top then top, line = tonumber(n), m[1] end
		end
	end
	local levels = { 0 }
	if top >= 2 then levels[#levels + 1] = math.ceil(top / 2) end
	if top >= 1 then levels[#levels + 1] = top end
	local list = {}
	for _, lv in ipairs(levels) do
		local function try(inc)
			local raw = "Rarity: RARE\nProbe\n" .. baseName .. "\nQuality: 20\nImplicits: 0\n" .. string.format("%d%% increased Physical Damage", inc)
			if lv > 0 then raw = raw .. "\n" .. line:gsub("%d+", tostring(lv), 1) end
			local it = new("Item"):Item(raw)
			return dpsOf(calcFunc({ repSlotName = slot, repItem = it })), num(it.weaponData[1].TotalDPS)
		end
		local ok, need = pcall(function()
			local x0, x1 = 100, 300
			local d0 = try(x0)
			local d1, w1 = try(x1)
			for _ = 1, 6 do
				if math.abs(d1 / want - 1) < 0.002 then break end
				local perInc = (d1 - d0) / (x1 - x0)
				-- physical damage on the weapon does nothing for this skill
				if perInc <= 0 then return nil end
				local x = math.floor(x1 + (want - d1) / perInc + 0.5)
				if x < 0 then return 0 end
				if x == x1 then break end
				x0, d0 = x1, d1
				x1 = x
				d1, w1 = try(x)
			end
			return math.ceil(w1)
		end)
		if ok and need and need > 0 then list[#list + 1] = { levels = lv, weaponDps = need, word = word } end
	end
	return list
end

function Upgrade.itemStep(goal, calcFunc, baseOut, slot, item, step)
	local ok, out = pcall(calcFunc, { repSlotName = slot, repItem = item })
	step.slotName = slot
	step.apply = { kind = "item", slotName = slot, rawText = item:BuildRaw() }
	return Upgrade.step(goal, baseOut, ok and out or nil, step)
end

-- Real result of changing the tree: the change is made on the spec, calculated in full and then put back.
function Upgrade.tryTree(change)
	local spec = build.spec
	local state, jewels = spec:CreateUndoState(), copyTable(spec.jewels, true)
	local ok, out = pcall(function()
		change()
		return build.calcsTab.calcs.buildOutput(build, "MAIN").player.output
	end)
	spec:RestoreUndoState(state)
	spec.jewels = jewels
	spec:BuildAllDependsAndPaths()
	return ok and out or nil
end

function Upgrade.passives(goal, calcFunc, baseOut, limit)
	local base = Upgrade.measure(baseOut)
	local unspent = Upgrade.unspentPoints()
	local ranked = {}
	for _, n in ipairs(reachableNotables(6)) do
		if n.type == "Notable" then
			local add = {}
			for _, pn in ipairs(n.path) do add[pn] = true end
			local ok, out = pcall(calcFunc, { addNodes = add })
			local score = ok and out and Upgrade.score(goal, base, Upgrade.measure(out)) or 0
			if score > 0 then
				local isAsc = (n.ascendancyName or "") ~= ""
				ranked[#ranked + 1] = {
					id = "passive_" .. n.id, nodeId = n.id, points = #n.path, score = score / #n.path,
					affordable = not isAsc and #n.path <= unspent, isAsc = isAsc,
				}
			end
		end
	end
	table.sort(ranked, function(a, b)
		if a.affordable ~= b.affordable then return a.affordable end
		return byScore(a, b)
	end)
	local steps = {}
	for i = 1, math.min(#ranked, limit * 2) do
		local r = ranked[i]
		if #steps >= limit then break end
		local out = Upgrade.tryTree(function() allocPassive(build.spec.nodes[r.nodeId]) end)
		local node = build.spec.nodes[r.nodeId]
		local stats = {}
		for _, sl in ipairs(node.sd or {}) do stats[#stats + 1] = stripColorCodes(sl) end
		local cost = r.isAsc and string.format("Needs %d ascendancy point%s.", r.points, r.points == 1 and "" or "s")
			or r.affordable and string.format("Uses %d of your %d unspent passive points.", r.points, unspent)
			or string.format("Needs %d passive point%s. You have %d unspent.", r.points, r.points == 1 and "" or "s", unspent)
		steps[#steps + 1] = Upgrade.step(goal, baseOut, out, {
			id = r.id, kind = "passive", effort = "free", ready = r.affordable,
			title = "Take the passive " .. stripColorCodes(node.dn or node.name or ""),
			detail = cost .. " " .. table.concat(stats, "; "),
			nodeId = r.nodeId, points = r.points,
			apply = r.affordable and { kind = "passive", nodeId = r.nodeId } or nil,
		})
	end
	return steps
end

function Upgrade.canCraft(item)
	return item and item.base and not item.corrupted and not item.mirrored
end

-- Perfect runes are not suggested and special runes are never replaced: PathTune has no prices to weigh them with.
function Upgrade.isPlainRune(name)
	return name:match("^%a+ Rune$") ~= nil or name:match("^Lesser %a+ Rune$") ~= nil or name:match("^Greater %a+ Rune$") ~= nil
end

function Upgrade.runes(goal, calcFunc, baseOut)
	local level = num(build.characterLevel)
	local runeNames = {}
	for name in pairs(data.itemMods.Runes or {}) do
		if Upgrade.isPlainRune(name) then runeNames[#runeNames + 1] = name end
	end
	table.sort(runeNames)
	local steps = {}
	for _, eq in ipairs(Upgrade.equipped()) do
		local it = eq.item
		if Upgrade.canCraft(it) and num(it.itemSocketCount) > 0 then
			local baseType, itemType = it:GetSocketedAugmentTypes()
			local bestTier = {}
			for _, name in ipairs(runeNames) do
				local def = data.itemMods.Runes[name]
				local mod = def[itemType] or def[baseType or ""]
				if mod and mod.type == "Rune" and num(mod.levelReq) <= level and not (it.rarity == "UNIQUE" and not mod.canSocketInUniqueItems) then
					local family = name:gsub("^Lesser ", ""):gsub("^Greater ", "")
					if not bestTier[family] or num(mod.levelReq) > bestTier[family].req then
						bestTier[family] = { name = name, req = num(mod.levelReq), mod = mod }
					end
				end
			end
			local targets, seen, hasEmpty = {}, {}, false
			for i = 1, it.itemSocketCount do
				local cur = it.runes[i] or "None"
				if cur == "None" then
					if not hasEmpty then targets = { { i = i } } end
					hasEmpty = true
				elseif not hasEmpty and not seen[cur] and Upgrade.isPlainRune(cur) then
					seen[cur] = true
					targets[#targets + 1] = { i = i, old = cur }
				end
			end
			local best
			for _, t in ipairs(targets) do
				for _, r in pairs(bestTier) do
					if r.name ~= t.old then
						local c = Upgrade.clone(it)
						for i = 1, c.itemSocketCount do c.runes[i] = c.runes[i] or "None" end
						c.runes[t.i] = r.name
						c:UpdateRunes()
						c:BuildAndParseRaw()
						local itemName = stripColorCodes(it.name or it.baseName or eq.slot)
						local s = Upgrade.itemStep(goal, calcFunc, baseOut, eq.slot, c, {
							id = "rune_" .. eq.slot .. "_" .. r.name, kind = "rune", effort = "craft", ready = true,
							title = string.format("Put a %s in your %s", r.name, eq.slot),
							detail = (t.old and string.format("Replaces the %s in %s. The old rune is lost.", stripColorCodes(t.old), itemName)
								or string.format("%s has an empty rune socket.", itemName)) .. " Gives " .. stripColorCodes(r.mod[1]) .. ".",
							emptySocket = t.old == nil,
						})
						if s and (not best or byScore(s, best)) then best = s end
					end
				end
			end
			steps[#steps + 1] = best
		end
	end
	return steps
end

function Upgrade.quality(goal, calcFunc, baseOut)
	local steps = {}
	for _, eq in ipairs(Upgrade.equipped()) do
		local it = eq.item
		if Upgrade.canCraft(it) and (it.base.weapon or it.base.armour) and num(it.quality) < 20 then
			local c = Upgrade.clone(it)
			c.quality = 20
			c:BuildAndParseRaw()
			steps[#steps + 1] = Upgrade.itemStep(goal, calcFunc, baseOut, eq.slot, c, {
				id = "quality_" .. eq.slot, kind = "quality", effort = "craft", ready = true,
				title = string.format("Raise the quality of your %s to 20%%", eq.slot),
				detail = string.format("%s is at %d%% quality.", stripColorCodes(it.name or it.baseName or eq.slot), num(it.quality)),
			})
		end
	end
	return steps
end

function Upgrade.anoints(goal, calcFunc, baseOut, limit)
	local amulet = build.itemsTab.slots["Amulet"]
	local it = amulet and num(amulet.selItemId) > 0 and build.itemsTab.items[amulet.selItemId] or nil
	if not Upgrade.canCraft(it) then return {} end
	local base = Upgrade.measure(baseOut)
	local nodes = {}
	for id, n in pairs(build.spec.nodes) do
		if type(id) == "number" and n.type == "Notable" and not n.alloc and (n.ascendancyName or "") == ""
			and (n.dn or "") ~= "" and type(n.recipe) == "table" and #n.recipe >= 1 then
			nodes[#nodes + 1] = n
		end
	end
	table.sort(nodes, function(a, b) return a.id < b.id end)
	local function scoreOf(list)
		local add = {}
		for _, n in ipairs(list) do add[n] = true end
		local ok, out = pcall(calcFunc, { addNodes = add })
		local m = ok and out and Upgrade.measure(out)
		if not m then return 0, true end
		return Upgrade.score(goal, base, m), m.dps ~= base.dps or m.tough ~= base.tough or m.hit ~= base.hit
	end
	-- Most notables do nothing for this build, so test ten at once and look closer only when something changes
	local ranked = {}
	for i = 1, #nodes, 10 do
		local group = {}
		for j = i, math.min(i + 9, #nodes) do group[#group + 1] = nodes[j] end
		local _, changed = scoreOf(group)
		if changed then
			for _, n in ipairs(group) do
				local score = scoreOf({ n })
				if score > 0 then ranked[#ranked + 1] = { id = tostring(n.id), node = n, score = score } end
			end
		end
	end
	table.sort(ranked, byScore)
	local steps = {}
	for i = 1, math.min(#ranked, limit * 3) do
		if #steps >= limit then break end
		local n = ranked[i].node
		local c = Upgrade.clone(it)
		local old
		for k = #c.enchantModLines, 1, -1 do
			local line = stripColorCodes(tostring(c.enchantModLines[k].line or ""))
			if line:find("^Allocates ") then
				old = line:gsub("^Allocates ", "")
				table.remove(c.enchantModLines, k)
			end
		end
		table.insert(c.enchantModLines, 1, { enchant = true, line = "Allocates " .. n.dn })
		c:BuildAndParseRaw()
		local emotions, stats = {}, {}
		for _, em in ipairs(n.recipe) do emotions[#emotions + 1] = tostring(em) end
		for _, sl in ipairs(n.sd or {}) do stats[#stats + 1] = stripColorCodes(sl) end
		steps[#steps + 1] = Upgrade.itemStep(goal, calcFunc, baseOut, "Amulet", c, {
			id = "anoint_" .. n.id, kind = "anoint", effort = "craft", ready = true,
			title = "Anoint your amulet with " .. stripColorCodes(n.dn),
			detail = table.concat(stats, "; ") .. (old and (". Replaces " .. old .. ".") or "."),
			emotions = emotions,
		})
	end
	return steps
end

-- "Your current item plus these two stats". The stats are ones that can really roll on that base at this level.
-- One-line modifiers the character's level can find. Without `all`, only those PathTune can also search for on the trade site.
function Upgrade.modPool(all)
	local level = num(build.characterLevel)
	local wanted = {}
	for _, spec in ipairs(TRADE_STAT_SPECS) do wanted[spec.hash] = true end
	local pool = {}
	for id, m in pairs(data.itemMods.Item or {}) do
		if type(m) == "table" and m[1] and not m[2] and m.source == nil and (m.type == "Prefix" or m.type == "Suffix")
			and num(m.level) <= level and type(m.tradeHashes) == "table" then
			local h = next(m.tradeHashes)
			if h and next(m.tradeHashes, h) == nil and (all or wanted[tonumber(h)]) then
				pool[#pool + 1] = { id = tostring(id), hash = tonumber(h), mod = m }
			end
		end
	end
	table.sort(pool, function(a, b) return a.id < b.id end)
	return pool
end

-- The best tier of each of them that this base can have
function Upgrade.bestRolls(pool, base)
	local tags, best = CraftHelpers.buildBaseTagSet(base), {}
	for _, p in ipairs(pool) do
		local cur = best[p.hash]
		if (not cur or num(p.mod.level) > num(cur.level)) and CraftHelpers.canModSpawnOnTags(p.mod, tags) then best[p.hash] = p.mod end
	end
	return best
end

function Upgrade.gear(goal, calcFunc, baseOut, limit)
	local pool = Upgrade.modPool()
	local protected = {}
	for _, w in ipairs(computeWeakestSlots()) do
		for _, warn in ipairs(w.sustainWarnings or {}) do
			if warn:find("[Mm]ana") then protected[w.slotName] = true end
		end
	end
	local steps = {}
	for _, eq in ipairs(Upgrade.equipped()) do
		local it = eq.item
		local occupied = eq.slot:find("^Weapon 2") and not it and checkOffhandOccupiedBy2H(eq.slot)
		if not occupied and not protected[eq.slot] and not (it and (it.rarity == "UNIQUE" or it.rarity == "RELIC")) then
			local okItem, start = pcall(function()
				return it and Upgrade.clone(it) or new("Item"):Item("Rarity: RARE\nNew Item\n" .. makeTradeBaseText(eq.slot) .. "\nImplicits: 0")
			end)
			if okItem and start and start.base then
				local have = {}
				for _, ml in ipairs(start.explicitModLines or {}) do have[CraftHelpers.normalizeModTemplate(stripColorCodes(tostring(ml.line or "")))] = true end
				local bestRoll = Upgrade.bestRolls(pool, start.base)
				local function withLines(lines)
					local c = Upgrade.clone(start)
					for _, l in ipairs(lines) do table.insert(c.explicitModLines, { line = l }) end
					c:BuildAndParseRaw()
					return c
				end
				local tested = {}
				for hash, m in pairs(bestRoll) do
					local line = interpolateModRanges(m[1], 50)
					if not have[CraftHelpers.normalizeModTemplate(line)] then
						local s = Upgrade.itemStep(goal, calcFunc, baseOut, eq.slot, withLines({ line }), { id = tostring(hash) })
						if s then s.line = line; tested[#tested + 1] = s end
					end
				end
				table.sort(tested, byScore)
				if tested[1] then
					local lines = { tested[1].line, tested[2] and tested[2].line or nil }
					local step = Upgrade.itemStep(goal, calcFunc, baseOut, eq.slot, withLines(lines), {
						id = "trade_" .. eq.slot, kind = "trade", effort = "trade", ready = true,
						title = (it and "Upgrade your " or "Fill your empty ") .. eq.slot,
						detail = it and string.format("Measured as your current %s with these stats added: %s.", eq.slot, table.concat(lines, " and "))
							or string.format("This slot is empty. Measured with: %s.", table.concat(lines, " and ")),
						wantedStats = lines,
					})
					if step then
						step.apply = nil
						steps[#steps + 1] = step
					end
				end
			end
		end
	end
	table.sort(steps, byScore)
	while #steps > limit do table.remove(steps) end
	return steps
end

function Upgrade.supports(goal, baseOut)
	local steps = {}
	for _, su in ipairs(dispatch("coach_analyze", {}).supportUpgrades) do
		local grp = build.skillsTab.socketGroupList[su.groupIndex]
		local idx = su.replaceGemIndex or (#grp.gemList + 1)
		local saved = grp.gemList[idx]
		grp.gemList[idx] = newGemInstance(data.gems[su.gemId], su.level, 0)
		build.skillsTab:ProcessSocketGroup(grp)
		local ok, env = pcall(build.calcsTab.calcs.buildOutput, build, "MAIN")
		grp.gemList[idx] = saved
		build.skillsTab:ProcessSocketGroup(grp)
		steps[#steps + 1] = Upgrade.step(goal, baseOut, ok and env.player.output or nil, {
			id = "support_" .. su.gemId, kind = "support", effort = "free", ready = true,
			title = string.format("%s %s in %s", su.replaceGemName and ("Swap " .. su.replaceGemName .. " for") or "Add", su.gemName, su.groupLabel),
			detail = "Free if you already own the gem. Fits your attributes, Spirit and mana.",
			apply = { kind = "support", groupIndex = su.groupIndex, gemId = su.gemId, replaceGemIndex = su.replaceGemIndex, level = su.level },
		})
	end
	-- Several gems can compete for one place: only the best of them can be used
	table.sort(steps, byScore)
	local best, taken = {}, {}
	for _, s in ipairs(steps) do
		local place = s.apply.groupIndex .. ":" .. (s.apply.replaceGemIndex or "new")
		if not taken[place] then
			taken[place] = true
			best[#best + 1] = s
		end
	end
	return best
end

-- Weakest hit first, with the reason in plain words and the other ways this build can die.
function Upgrade.survival(out, resistState)
	local hits = {}
	for _, t in ipairs(Upgrade.HIT_TYPES) do
		local raw = out[t .. "MaximumHitTaken"]
		hits[#hits + 1] = { type = t, hit = num(raw), immune = raw == math.huge }
	end
	table.sort(hits, function(a, b)
		if a.immune ~= b.immune then return b.immune end
		return a.hit < b.hit
	end)
	local risks = {}
	local function risk(id, title, detail) risks[#risks + 1] = { id = id, title = title, detail = detail } end
	local life, es = num(out.LifeRecoverable), num(out.EnergyShieldRecoveryCap)
	if life <= 0 then life = num(out.LifeUnreserved) end

	local w = hits[1]
	local why = {}
	if w.hit > 0 then
		local pool = num(out[w.type .. "TotalHitPool"])
		local blocked = pool > 0 and math.max(0, math.floor((1 - pool / w.hit) * 100 + 0.5)) or 0
		why[#why + 1] = string.format("You have %s Life%s, and about %d%% of a %s hit this size is stopped.",
			formatInt(life), es > 0 and (" and " .. formatInt(es) .. " Energy Shield") or "", blocked, w.type)
		local rs = resistState[w.type:lower()]
		if rs and rs.locked then
			why[#why + 1] = string.format("%s Resistance is locked at %d%% by %s, so more resistance does nothing here.", w.type, math.floor(rs.value), rs.lockSource)
			why[#why + 1] = rs.armourAppliesPct > 0
				and string.format("%d%% of your Armour also works against %s hits, so more Armour or more Life helps.", math.floor(rs.armourAppliesPct), w.type)
				or "More Life or Energy Shield helps."
		elseif rs and rs.ignored then
			why[#why + 1] = string.format("%s Resistance is ignored on this build, so more Life or Energy Shield helps.", w.type)
		elseif rs and rs.value < rs.max then
			why[#why + 1] = string.format("%s Resistance is %d%%, which is %d%% below the %d%% limit. That is the main reason.",
				w.type, math.floor(rs.value), math.ceil(rs.max - rs.value), math.floor(rs.max))
		elseif rs then
			why[#why + 1] = string.format("%s Resistance is already at its limit, so more Life or Energy Shield helps most.", w.type)
		else
			why[#why + 1] = "Resistances do not stop Physical hits. More Life, Energy Shield or Armour helps."
		end
		if w.type == "Chaos" and es > life * 0.2 then
			why[#why + 1] = "Chaos damage usually removes Energy Shield twice as fast."
		end
	end

	local cr = resistState.chaos
	if cr and not cr.locked and not cr.ignored and not (hits[5].type == "Chaos" and hits[5].immune) and cr.value < 30 then
		risk("chaos", cr.value < 0 and "Negative Chaos Resistance" or "Low Chaos Resistance",
			string.format("Chaos Resistance is %d%%%s.", math.floor(cr.value), cr.value < 0 and ", so you take extra Chaos damage" or ""))
	end
	if num(out.SelfStunChance) >= 50 then
		risk("stun", "Easy to stun", string.format("The enemy set in Smart Config stuns you on about %d%% of its hits. Your stun threshold is %s.",
			math.floor(num(out.SelfStunChance) + 0.5), formatInt(num(out.StunThreshold))))
	end
	local recovery = num(out.LifeRegenRecovery) + gainOf(out, "Life") + num(out.EnergyShieldRegenRecovery) + gainOf(out, "EnergyShield")
	if recovery < (life + es) * 0.05 then
		risk("recovery", "Slow recovery", string.format("Regeneration and leech give back %s per second out of %s. Flasks and Energy Shield recharge are not counted.",
			formatInt(recovery), formatInt(life + es)))
	end
	local cost, income = num(out.ManaPerSecondCost), num(out.ManaRegenRecovery) + gainOf(out, "Mana")
	if cost > income then
		risk("mana", "Mana runs dry", string.format("Your main skill costs %.1f mana per second and you get back %.1f. Your %s mana lasts about %d seconds.",
			cost, income, formatInt(num(out.ManaUnreserved)), math.floor(num(out.ManaUnreserved) / (cost - income))))
	end
	return { hits = hits, why = table.concat(why, " "), risks = risks, unspentPoints = Upgrade.unspentPoints() }
end

function Upgrade.survivalFixes()
	local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
	baseOut = baseOut or build.calcsTab.mainOutput
	local all = {}
	for _, list in ipairs({
		Upgrade.passives("survive", calcFunc, baseOut, 2),
		Upgrade.runes("survive", calcFunc, baseOut),
		Upgrade.anoints("survive", calcFunc, baseOut, 1),
		Upgrade.gear("survive", calcFunc, baseOut, 2),
	}) do
		for _, s in ipairs(list) do
			if s.after.hit > s.before.hit then all[#all + 1] = s end
		end
	end
	build.calcsTab:BuildOutput()
	-- Best of each kind first, so three fixes are not three versions of the same one. What you cannot take yet comes apart.
	table.sort(all, byScore)
	local fixes, more, later, usedKind = {}, {}, {}, {}
	for pass = 1, 2 do
		for _, s in ipairs(all) do
			if not s.ready then
				if pass == 1 then later[#later + 1] = s end
			elseif not s.picked and (pass == 2 or not usedKind[s.kind]) then
				s.picked, usedKind[s.kind] = true, true
				if #fixes < 3 then fixes[#fixes + 1] = s else more[#more + 1] = s end
			end
		end
	end
	table.sort(fixes, byScore)
	return { fixes = fixes, more = more, later = later }
end

function Upgrade.budgetPlan(params)
	local goal = tostring(params.goal or "balanced")
	if goal ~= "survive" and goal ~= "damage" and goal ~= "balanced" then error("Unknown goal: " .. goal) end
	local budget = tonumber(params.budget)
	if budget and budget <= 0 then budget = nil end
	local currency = tostring(params.currency or "exalted")
	if currency ~= "exalted" and currency ~= "divine" then error("Unknown currency: " .. currency) end
	local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
	baseOut = baseOut or build.calcsTab.mainOutput
	local function top(lists, limit)
		local out = {}
		for _, list in ipairs(lists) do for _, s in ipairs(list) do out[#out + 1] = s end end
		table.sort(out, byScore)
		while #out > limit do table.remove(out) end
		return out
	end
	local passives, now, later = Upgrade.passives(goal, calcFunc, baseOut, 2), {}, {}
	local pointsLeft = Upgrade.unspentPoints()
	for _, s in ipairs(passives) do
		if not s.ready then
			later[#later + 1] = s
		elseif s.points <= pointsLeft then
			pointsLeft = pointsLeft - s.points
			now[#now + 1] = s
		end
	end
	local free = top({ now, goal ~= "survive" and Upgrade.supports(goal, baseOut) or {} }, 4)
	local craft = top({ Upgrade.runes(goal, calcFunc, baseOut), Upgrade.quality(goal, calcFunc, baseOut), Upgrade.anoints(goal, calcFunc, baseOut, 1) }, 5)
	-- An empty socket costs nothing if the player already has the rune, so it comes before anything that replaces something
	table.sort(craft, function(a, b)
		if (a.emptySocket == true) ~= (b.emptySocket == true) then return a.emptySocket == true end
		return byScore(a, b)
	end)
	local slots = budget and math.max(1, math.min(3, math.floor(budget))) or 3
	local trade = Upgrade.gear(goal, calcFunc, baseOut, slots)
	for _, s in ipairs(trade) do
		if budget then
			local cap = budget / #trade
			s.maxPrice, s.currency = cap >= 1 and math.floor(cap) or budget, currency
		end
		s.tradeMode = goal == "survive" and "weakestHit" or goal == "damage" and "dps" or "balanced"
	end
	build.calcsTab:BuildOutput()
	local settings = {}
	for _, h in ipairs(extractCoachHints(baseOut, extractResistState(baseOut))) do
		if h.kind == "config" then settings[#settings + 1] = h end
	end
	return { goal = goal, budget = budget, currency = currency, unspentPoints = Upgrade.unspentPoints(),
		free = free, craft = craft, trade = trade, later = later, settings = settings }
end

-- ---------------------------------------------------------------------------
-- Support Swap Optimizer (F07)
-- ---------------------------------------------------------------------------

-- Real result of putting other gems in some places of the group ({ [gemIndex] = gem }), then puts the old gems back.
function Upgrade.tryGems(grp, changes)
	local saved, gems = grp.gemList, {}
	for i, gm in ipairs(saved) do gems[i] = gm end
	for i, gm in pairs(changes) do gems[i] = gm end
	grp.gemList = gems
	build.skillsTab:ProcessSocketGroup(grp)
	local ok, env = pcall(build.calcsTab.calcs.buildOutput, build, "MAIN")
	grp.gemList = saved
	build.skillsTab:ProcessSocketGroup(grp)
	return ok and env.player.output or nil
end

-- Supports GGG has retired stay in PoB 2's data without a cut level, so old builds still load. Lineage gems never have one.
function Upgrade.gemExists(gd)
	return num(gd.Tier) > 0 or (gd.tags and gd.tags.lineage) == true
end

-- The support's stats, and the same as the lines the game shows on the gem
function Upgrade.supportStats(ge)
	local set, stats = ge.statSets and ge.statSets[1] or {}, {}
	local level = set.levels and set.levels[1] or {}
	for i, s in ipairs(set.stats or {}) do stats[s] = tonumber(level[i]) or 1 end
	for _, s in ipairs(set.constantStats or {}) do stats[s[1]] = s[2] end
	local ok, raw = pcall(data.describeStats, stats, set.statDescriptionScope or "gem_stat_descriptions")
	local lines = {}
	for _, line in ipairs(ok and raw or {}) do lines[#lines + 1] = (stripColorCodes(line):gsub("%s*\n%s*", " ")) end
	return stats, lines
end

-- What a support asks of the player that the damage number does not show: PoB 2 counts the bonus as always on.
-- `have` holds the ids the skill already lives with. Conditions this build clearly meets are left out.
function Upgrade.needs(ge, active, have)
	local stats, lines = Upgrade.supportStats(ge)
	local list = {}
	local function need(id, text)
		if not (have and have[id]) then list[#list + 1] = { id = id, text = text } end
	end
	local function other(...)
		for _, as in ipairs(build.calcsTab.mainEnv.player.activeSkillList) do
			local all = as.socketGroup ~= active.socketGroup and as.socketGroup and as.socketGroup.enabled ~= false
			for _, t in ipairs({ ... }) do all = all and as.skillTypes[t] end
			if all then return true end
		end
	end
	local glory, combo = stats["active_skill_requires_X_glory"], stats["support_combo_finisher_required_number_of_combo_stacks"]
	if glory then
		need("glory", string.format("You need %d Glory for each use.", glory)
			.. (active.activeEffect.grantedEffect.skillTypes[SkillType.CanGainGlory] and " This skill already uses Glory, and the data does not say how the two add up, so try it in the game first." or ""))
	end
	if combo then need("combo", string.format("You need %d Combo for each use.", combo)) end
	local metres = num(stats["skill_unusable_until_moved_X_distance"]) / 10
	if metres > 0 then need("move", string.format("You have to move %d metres before each use.", metres)) end
	local main = active.activeEffect.grantedEffect.levels[active.activeEffect.level] or {}
	local cooldown = num(ge.levels and ge.levels[1] and ge.levels[1].cooldown)
	if cooldown > 0 and num(main.cooldown) == 0 then
		need("cooldown", string.format("The skill gets a Cooldown of %g seconds, so you cannot keep using it.", cooldown))
	end
	if num(stats["base_skill_cost_life_instead_of_mana_%"]) >= 100 then need("life", "The skill costs Life instead of Mana.") end
	for _, line in ipairs(lines) do
		if line:find("^Supported Skills Cost ") then need("cost", line .. ".") end
	end
	if stats["active_skill_cannot_manually_reload"] then need("reload", "You can only reload by dodging.") end
	for stat in pairs(stats) do
		if stat:find("if_projectile_attack_damage_hit", 1, true) and not other(SkillType.Attack, SkillType.Projectile) then
			need("ranged", "The bonus only works after a hit with a projectile attack, and you have no other skill that does that.")
		elseif stat:find("projectile", 1, true) and stat:find("if_melee_", 1, true) and not other(SkillType.Attack, SkillType.Melee) then
			need("melee", "The bonus only works after a melee hit, and you have no other skill that does that.")
		elseif stat == "skill_maximum_number_of_combo_stacks" and not other(SkillType.Attack, SkillType.Melee) then
			need("combo", "The bonus needs Combo from your other melee attacks, and you have none.")
		elseif stat:find("^support_rageforged_consumes_") and not build.calcsTab.mainEnv.player.modDB:Flag(nil, "Condition:CanGainRage") then
			need("rage", "The bonus spends Rage, and this build does not gain any.")
		elseif stat:find("^support_minion_pact_damage") and not other(SkillType.Minion) then
			need("minion", "The bonus takes Life from a minion, and you have none.")
		elseif stat:find("corpse_consumed_on_use", 1, true) then
			need("corpse", "The bonus needs a corpse close by for each use.")
		end
	end
	table.sort(list, function(a, b) return a.id < b.id end)
	return list
end

-- What a gem gives to or takes from the rest of the build, read from the game's own text: the last such verb before the
-- word decides ("Consumes Parried on Hit to grant 1 Frenzy Charge" gives a Frenzy Charge).
-- Glory is left out: every skill builds its own.
Upgrade.RESOURCES = { "Rage", "Frenzy Charge", "Power Charge", "Endurance Charge" }
Upgrade.LINK_VERBS = { { "grant", 1 }, { "gain", 1 }, { "generat", 1 }, { "build", 1 }, { "consum", 2 }, { "spend", 2 }, { "expend", 2 }, { "requir", 2 }, { " per ", 2 }, { "strengthens", 2 } }
function Upgrade.links(ge)
	local gives, uses = {}, {}
	local text = { ge.description or "" }
	for _, line in ipairs(select(2, Upgrade.supportStats(ge))) do text[#text + 1] = line end
	for sentence in (table.concat(text, "."):lower():gsub("\n", " ") .. "."):gmatch("([^%.]+)%.") do
		for _, res in ipairs(Upgrade.RESOURCES) do
			local at = sentence:find(res:lower(), 1, true)
			if at and not sentence:find("rage effect", 1, true) and not sentence:find("cannot gain", 1, true) then
				local pos, kind = 0, nil
				for _, v in ipairs(Upgrade.LINK_VERBS) do
					local from = 1
					while true do
						local p = sentence:find(v[1], from, true)
						if not p or p > at then break end
						if p > pos then pos, kind = p, v[2] end
						from = p + 1
					end
				end
				if kind == 1 then gives[res] = true elseif kind == 2 then uses[res] = true end
			end
		end
		if ge.support and sentence:find("additional charge", 1, true) then gives.more = true end
	end
	for _, res in ipairs(Upgrade.RESOURCES) do
		if table.concat(text, "."):lower():find("lose all " .. res:lower(), 1, true) then gives[res] = nil end
	end
	return gives, uses
end

-- Which resources the other skills give and use, with the names of the gems: { Rage = { gives = {...}, uses = {...} } }
function Upgrade.buildLinks(skip)
	local all = {}
	for _, res in ipairs(Upgrade.RESOURCES) do all[res] = { gives = {}, uses = {} } end
	for _, og in ipairs(build.skillsTab.socketGroupList) do
		if og ~= skip and og.enabled ~= false then
			local owner
			for _, gm in ipairs(og.gemList) do
				local ge = gm.enabled ~= false and gm.gemData and gm.gemData.grantedEffect
				if ge then
					local name = stripColorCodes(gm.nameSpec or ge.name)
					if not ge.support then owner = owner or name end
					if ge.support and owner then name = name .. " on " .. owner end
					local gives, uses = Upgrade.links(ge)
					for res in pairs(all) do
						if gives[res] then table.insert(all[res].gives, name) end
						if uses[res] then table.insert(all[res].uses, name) end
					end
				end
			end
		end
	end
	return all
end

-- What this build has for such a cost now, and the closest things that would help pay it
function Upgrade.needAdvice(ge, grp)
	local stats = Upgrade.supportStats(ge)
	local now, helps = {}, {}
	local glory, combo = stats["active_skill_requires_X_glory"], stats["support_combo_finisher_required_number_of_combo_stacks"]
	if not (glory or combo) then return now, helps end
	local lifePct = num(stats["active_skill_generates_%_of_life_spent_as_glory"])
	if glory and lifePct > 0 then
		local life, best = glory / lifePct * 100, nil
		local prev = build.mainSocketGroup
		for i, og in ipairs(build.skillsTab.socketGroupList) do
			if og ~= grp and og.enabled ~= false then
				build.mainSocketGroup = i
				local ok, env = pcall(build.calcsTab.calcs.buildOutput, build, "MAIN")
				local as = ok and env.player.mainSkill
				local cost = as and as.socketGroup == og and num(env.player.output.LifeCost) or 0
				if cost > 0 and (not best or cost > best.cost) then
					best = { cost = cost, name = stripColorCodes(as.activeEffect.grantedEffect.name) }
				end
			end
		end
		build.mainSocketGroup = prev
		now[1] = string.format("%d Glory takes %s Life spent on your other skills. ", glory, formatInt(life))
			.. (best and string.format("%s costs %s Life, so that is about %d uses each time.", best.name, formatInt(best.cost), math.ceil(life / best.cost))
				or "None of your other skills cost Life, so they would give you no Glory.")
	else
		for _, line in ipairs(select(2, Upgrade.supportStats(ge))) do
			if line:find("as Glory", 1, true) then now[#now + 1] = line .. "." end
		end
	end
	local wanted = glory and { "gain %d+ glory", "generate %d+ glory", "increased glory generation", "not consume glory" } or { "additional combo", "gain combo" }
	if lifePct > 0 then wanted[#wanted + 1] = "converted to life cost" end
	local near = {}
	for _, node in pairs(build.spec.nodes) do
		for _, line in ipairs((node.type == "Notable" or node.type == "Keystone") and node.sd or {}) do
			local low, hit = stripColorCodes(line):lower(), false
			for _, w in ipairs(wanted) do hit = hit or low:find(w) ~= nil end
			if hit and not low:find("banner") and not low:find("allies") and (node.alloc or num(node.pathDist) < 1000 and num(node.pathDist) > 0) then
				near[#near + 1] = { name = node.dn or "", points = node.alloc and 0 or num(node.pathDist), line = stripColorCodes(line), ascendancy = node.ascendancyName }
				break
			end
		end
	end
	table.sort(near, function(a, b)
		if a.points ~= b.points then return a.points < b.points end
		return a.name < b.name
	end)
	for i = 1, math.min(3, #near) do
		local n = near[i]
		helps[i] = string.format("%s (%s): %s", n.name, n.points == 0 and "you have it" or string.format("%d %s point%s away", n.points, n.ascendancy and "ascendancy" or "passive", n.points == 1 and "" or "s"), n.line)
	end
	for _, gd in pairs(data.gems) do
		local sup = gd.grantedEffect
		if sup and sup.support and Upgrade.gemExists(gd) and sup ~= ge then
			local s, lines = Upgrade.supportStats(sup)
			if glory and s["gain_X_glory_when_an_enemy_is_killed"] then
				helps[#helps + 1] = string.format("%s on the same skill: %s", gd.name, lines[1] or "")
			elseif lifePct > 0 and num(s["base_skill_cost_life_instead_of_mana_%"]) == 100 then
				helps[#helps + 1] = string.format("%s on another skill: %s", gd.name, lines[1] or "")
			end
		end
	end
	return now, helps
end

-- Two supports of one family cannot sit in the same skill (PoB 2's addBestSupport keeps only one of them)
function Upgrade.sameFamily(a, b)
	if a.id == b.id then return true end
	for _, fa in ipairs(a.gemFamily or {}) do
		for _, fb in ipairs(b.gemFamily or {}) do
			if fa == fb then return true end
		end
	end
	return false
end

function Upgrade.supportSwaps(params)
	local mainIndex = build.mainSocketGroup
	local gi = math.floor(num(params.groupIndex or mainIndex or 1))
	local grp = build.skillsTab.socketGroupList[gi]
	local activeSkill = grp and findActiveSkillForGroup(grp)
	if not activeSkill then
		return { swaps = {}, current = {}, setups = {}, aspects = {}, ideas = {}, kept = {}, left = {}, emptyReason = "Choose a skill that is switched on first." }
	end
	-- The skill is measured as if it were the main skill, and everything is put back even when a test fails
	local gem = activeSkill.activeEffect.srcInstance
	local prevSet = gem and gem.statSet
	build.mainSocketGroup = gi
	local ok, res = pcall(Upgrade.supportSearch, params, gi, grp, activeSkill, mainIndex, gem)
	if gem then gem.statSet = prevSet end
	build.mainSocketGroup = mainIndex
	build.skillsTab:ProcessSocketGroup(grp)
	build.calcsTab:BuildOutput()
	if not ok then error(res, 0) end
	return res
end

-- What else a support can do for a skill besides its own damage. `less` marks numbers where lower is better.
Upgrade.ASPECTS = {
	{ id = "cooldown", label = "Shorter Cooldown", key = "Cooldown", less = true, unit = "s" },
	{ id = "duration", label = "Lasts longer", key = "Duration", unit = "s" },
	{ id = "area", label = "Larger area", key = "AreaOfEffectMod", types = { "Area" }, scale = 100, unit = "%" },
	{ id = "aura", label = "Stronger aura", key = "AuraEffectMod", types = { "Aura" }, scale = 100, unit = "%" },
	{ id = "speed", label = "Faster to use", key = "Speed", types = { "Attack", "Spell" }, unit = " per second" },
	{ id = "cost", label = "Costs less Mana", key = "ManaCost", less = true, unit = "" },
}

function Upgrade.supportSearch(params, gi, grp, activeSkill, mainIndex, gem)
	local isMain = gi == mainIndex
	local mainGe = activeSkill.activeEffect.grantedEffect
	local baseOut, part = Upgrade.tryGems(grp, {}), nil
	-- Some skills open on a part that deals no damage (Sandblast: "Base" and "Sand Disk"), so the part that does is used
	if dpsOf(baseOut or {}) <= 0 and gem and #(mainGe.statSets or {}) > 1 then
		local keep = gem.statSet
		for i, set in ipairs(mainGe.statSets) do
			gem.statSet = { index = i, [mainGe.id] = i }
			local out = Upgrade.tryGems(grp, {})
			if out and dpsOf(out) > dpsOf(baseOut or {}) then baseOut, part, keep = out, set.label, gem.statSet end
		end
		gem.statSet = keep
	end
	if not baseOut then error("This skill could not be calculated.", 0) end
	local deals = dpsOf(baseOut) > 0
	-- The same change, seen from the build's main skill
	local function whole(changes)
		build.mainSocketGroup = mainIndex
		local out = Upgrade.tryGems(grp, changes)
		build.mainSocketGroup = gi
		return out
	end
	local mainBase = not isMain and whole({}) or nil
	local withLineage = params.lineage == true
	local base = Upgrade.measure(baseOut)

	local current, places, supports, used, have, kept, left = {}, {}, {}, {}, {}, {}, {}
	local links, ownGives = Upgrade.buildLinks(grp), Upgrade.links(mainGe)
	for i, gm in ipairs(grp.gemList) do
		local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
		local name = stripColorCodes(gm.nameSpec or (ge and ge.name) or "")
		if ge and ge.support then
			supports[i] = ge
			for _, n in ipairs(Upgrade.needs(ge, activeSkill)) do have[n.id] = true end
			current[#current + 1] = { gemIndex = i, name = name, level = num(gm.level) }
			local off = copyTable(gm, true)
			off.enabled = false
			local out = Upgrade.tryGems(grp, { [i] = off })
			-- A support that feeds the other skills is not swapped away: its worth is not in this skill's numbers
			local gives, feeds = Upgrade.links(ge), {}
			for _, res in ipairs(Upgrade.RESOURCES) do
				if (gives[res] or (gives.more and ownGives[res])) and #links[res].uses > 0 then
					feeds[#feeds + 1] = string.format("%s for %s", res:find("Charge") and res .. "s" or res, table.concat(links[res].uses, ", "))
				end
			end
			if #feeds > 0 then
				kept[#kept + 1] = { name = name, text = "Gives " .. table.concat(feeds, ", and ") .. "." }
			else
				-- The same damage without it: its worth is not in this number, so it is not swapped away unless asked
				local unseen = out and deals and math.abs(dpsOf(baseOut) - dpsOf(out)) < 0.001 * dpsOf(baseOut)
				local lines = unseen and select(2, Upgrade.supportStats(ge)) or nil
				if unseen and params.replaceUnseen ~= true then
					local noRage = Upgrade.supportStats(ge)["support_rageforged_consumes_X_rage_to_enrage_skill_use"] and num(baseOut.Rage) == 0
					left[#left + 1] = { name = name, text = table.concat(lines, ". ") .. "." .. (noRage and " Your Rage is set to 0 in Smart Config, so this counts as nothing." or "") }
				else
					places[#places + 1] = { index = i, name = name, loss = out and dpsOf(baseOut) - dpsOf(out) or 0, unseen = lines, out = out }
				end
			end
		end
	end
	-- A normal support can be used on several skills, a Lineage support only once in the build
	for _, og in ipairs(build.skillsTab.socketGroupList) do
		for _, gm in ipairs(og.gemList or {}) do
			if og == grp or (gm.gemData and gm.gemData.tags and gm.gemData.tags.lineage) then
				used[(gm.nameSpec or (gm.gemData and gm.gemData.name) or ""):lower()] = true
			end
		end
	end
	-- A skill holds at most 5 supports and 6 gems. Empty places are filled before anything is replaced.
	for i = 1, math.min(5 - #current, 6 - #grp.gemList) do
		places[#places + 1] = { index = #grp.gemList + i, loss = -math.huge }
	end
	table.sort(places, function(a, b)
		if a.loss ~= b.loss then return a.loss < b.loss end
		return a.index < b.index
	end)

	local candidates, costly, skippedLineage = {}, {}, 0
	for _, g in pairs(data.gems) do
		local ge = g.grantedEffect
		if ge and ge.support and g.name and Upgrade.gemExists(g) and not used[g.name:lower()] then
			local ok, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, activeSkill)
			if ok and fits then
				if g.tags and g.tags.lineage and not withLineage then
					skippedLineage = skippedLineage + 1
				else
					local c = { id = g.id, data = g, ge = ge, level = resolveSafeGemLevel(g), score = -math.huge, needs = Upgrade.needs(ge, activeSkill, have) }
					local list = #c.needs > 0 and costly or candidates
					list[#list + 1] = c
				end
			end
		end
	end
	table.sort(candidates, function(a, b) return a.id < b.id end)

	local best, checkedPairs = {}, 0
	local aspects, quiet = {}, {}
	-- Keeps the best support for each other thing the skill can gain. Nothing in the build may break for it.
	local function look(c, place, out)
		local seen, broken = false, Upgrade.breaks(baseOut, out)
		-- "empty" is the value with nothing in that place: the gem must earn the gain itself, not the removal of another gem
		local empty = place.out or baseOut
		local function offer(id, label, before, after, less, unit, bare)
			local sign = less and -1 or 1
			local gain = pctDiff(after, before) * sign
			if before <= 0 or gain < 1 or (bare and pctDiff(after, bare) * sign < 1) then return end
			seen = true
			if broken then return end
			if not aspects[id] or gain > aspects[id].gain then
				aspects[id] = {
					id = id, label = label, gain = gain, before = before, after = after, unit = unit,
					ownPct = deals and pctDiff(dpsOf(out), dpsOf(baseOut)) or nil,
					changes = { { from = place.name, fromUnseen = place.unseen, to = stripColorCodes(c.data.name), level = c.level, lineage = c.data.tags and c.data.tags.lineage == true or false, text = select(2, Upgrade.supportStats(c.ge)) } },
					apply = { groupIndex = gi, gems = { { gemIndex = place.index, gemId = c.id, level = c.level } } },
				}
			end
		end
		for _, a in ipairs(Upgrade.ASPECTS) do
			local fits = not a.types
			for _, t in ipairs(a.types or {}) do fits = fits or activeSkill.skillTypes[SkillType[t]] end
			if a.id == "speed" and num(baseOut.Cooldown) > 0 then fits = false end
			if fits and baseOut[a.key] and out[a.key] then
				offer(a.id, a.label, num(baseOut[a.key]) * (a.scale or 1), num(out[a.key]) * (a.scale or 1), a.less, a.unit, num(empty[a.key]) * (a.scale or 1))
			end
		end
		if mainBase then
			local w = whole({ [place.index] = newGemInstance(c.data, c.level, 0) })
			if w then
				offer("main", "More damage for your main skill", dpsOf(mainBase), dpsOf(w), false, " DPS")
				offer("ehp", "Harder to kill", num(mainBase.TotalEHP), num(w.TotalEHP), false, " eHP")
			end
		else
			offer("ehp", "Harder to kill", num(baseOut.TotalEHP), num(out.TotalEHP), false, " eHP")
		end
		if deals and pctDiff(dpsOf(out), dpsOf(empty)) >= 0.5 then seen = true end
		if broken and place.out then broken = Upgrade.breaks(place.out, out) end
		if not seen and not broken then quiet[#quiet + 1] = c end
	end
	-- Tests one or two gems in their places and keeps the best legal set of that size
	local function test(gems, best)
		local changes, taken = {}, {}
		for _, x in ipairs(gems) do
			changes[x.place.index] = newGemInstance(x.gem.data, x.gem.level, 0)
			taken[x.place.index] = true
		end
		for n, x in ipairs(gems) do
			for i, ge in pairs(supports) do
				if not taken[i] and Upgrade.sameFamily(x.gem.ge, ge) then return nil end
			end
			for m = n + 1, #gems do
				if Upgrade.sameFamily(x.gem.ge, gems[m].gem.ge) then return nil end
			end
		end
		local out = Upgrade.tryGems(grp, changes)
		if not out then return nil end
		if gems[1].look then look(gems[1].gem, gems[1].place, out) end
		if not deals then return nil end
		local score = Upgrade.score("damage", base, Upgrade.measure(out))
		if score > (best[#gems] and best[#gems].score or 0.5) then
			local step = Upgrade.step("damage", baseOut, out, { id = "swap_" .. #gems, changes = {}, apply = { groupIndex = gi, gems = {} } })
			if step then
				for i, x in ipairs(gems) do
					step.changes[i] = { from = x.place.name, fromUnseen = x.place.unseen, to = stripColorCodes(x.gem.data.name), level = x.gem.level, lineage = x.gem.data.tags and x.gem.data.tags.lineage == true or false, text = select(2, Upgrade.supportStats(x.gem.ge)) }
					step.apply.gems[i] = { gemIndex = x.place.index, gemId = x.gem.id, level = x.gem.level }
				end
				best[#gems] = step
			end
		end
		return score
	end
	local function strongest()
		table.sort(candidates, function(a, b)
			if a.score ~= b.score then return a.score > b.score end
			return a.id < b.id
		end)
	end

	-- shortcut: every gem is tested in the weakest place, but only the strongest 20 in the others and the strongest
	-- 12 as pairs in the 4 weakest places. The counts are shown to the player. Test all pairs if PoB ever gets much faster.
	for _, c in ipairs(places[1] and candidates or {}) do
		c.score = test({ { place = places[1], gem = c, look = true } }, best) or c.score
	end
	strongest()
	for i = 1, deals and math.min(20, #candidates) or 0 do
		for p = 2, #places do
			if places[p].name then
				local s = test({ { place = places[p], gem = candidates[i] } }, best)
				if s and s > candidates[i].score then candidates[i].score = s end
			end
		end
	end
	strongest()
	for p = 1, deals and math.min(4, #places) or 0 do
		for q = p + 1, math.min(4, #places) do
			for i = 1, math.min(12, #candidates) do
				for j = 1, math.min(12, #candidates) do
					-- The order only matters when the gems replace different supports, and then not for the result
					if i < j then
						test({ { place = places[p], gem = candidates[i] }, { place = places[q], gem = candidates[j] } }, best)
						checkedPairs = checkedPairs + 1
					end
				end
			end
		end
	end
	-- Supports that change how the skill is used are never a simple swap. The 3 strongest are listed apart, with their price.
	local setups = {}
	for _, c in ipairs(deals and costly or {}) do
		local own = {}
		for _, place in ipairs(places) do test({ { place = place, gem = c } }, own) end
		if own[1] then
			own[1].needs, own[1].ge = c.needs, c.ge
			setups[#setups + 1] = own[1]
		end
	end
	table.sort(setups, function(a, b)
		if a.score ~= b.score then return a.score > b.score end
		return a.apply.gems[1].gemId < b.apply.gems[1].gemId
	end)
	while #setups > 3 do table.remove(setups) end
	for _, s in ipairs(setups) do
		s.now, s.helps = Upgrade.needAdvice(s.ge, grp)
		s.ge = nil
	end

	-- Supports the numbers cannot judge, but that suit this skill: they feed another skill, or are made for what it does.
	-- "Made for" means the support asks for a trait that fewer than 1 in 10 skills have.
	local count, total, traits = {}, 0, {}
	for _, g in pairs(data.gems) do
		local ge = g.grantedEffect
		if ge and not ge.support and num(g.Tier) > 0 then
			total = total + 1
			for t in pairs(ge.skillTypes or {}) do count[t] = (count[t] or 0) + 1 end
		end
	end
	for t in pairs(mainGe.skillTypes or {}) do traits[t] = (count[t] or 0) < total / 10 end
	local ideas, families = {}, {}
	table.sort(quiet, function(a, b) return a.data.name > b.data.name end)
	for _, c in ipairs(quiet) do
		local text = select(2, Upgrade.supportStats(c.ge))
		local family = (c.ge.gemFamily or {})[1] or c.id
		-- One tier of each support is enough, and Darkness belongs to skills that use it
		local clash = families[family] or (table.concat(text, " "):find("Darkness", 1, true) and not (mainGe.description or ""):find("Darkness", 1, true)) or false
		for _, ge in pairs(supports) do clash = clash or Upgrade.sameFamily(c.ge, ge) end
		local gives, why = Upgrade.links(c.ge), nil
		for _, res in ipairs(Upgrade.RESOURCES) do
			if not why and gives[res] and #links[res].uses > 0 then why = string.format("Gives %s for %s.", res:find("Charge") and res .. "s" or res, table.concat(links[res].uses, ", ")) end
		end
		local rank = why and 1 or 2
		for _, t in ipairs(c.ge.requireSkillTypes or {}) do
			if not why and traits[t] then why = "Made for skills like this one." end
		end
		if why and not clash then
			families[family] = true
			ideas[#ideas + 1] = { gemId = c.id, name = stripColorCodes(c.data.name), why = why, rank = rank, text = text }
		end
	end
	table.sort(ideas, function(a, b)
		if a.rank ~= b.rank then return a.rank < b.rank end
		return a.name < b.name
	end)
	while #ideas > 6 do table.remove(ideas) end
	local other = {}
	for _, a in pairs(aspects) do other[#other + 1] = a end
	table.sort(other, function(a, b)
		if a.gain ~= b.gain then return a.gain > b.gain end
		return a.id < b.id
	end)

	local swaps = {}
	if best[1] then swaps[1] = best[1] end
	-- A second gem has to earn its place
	if best[2] and best[2].score > (best[1] and best[1].score or 0) + 0.5 then swaps[#swaps + 1] = best[2] end
	return {
		groupIndex = gi, skillName = stripColorCodes(mainGe.name or grp.label or "Skill"), current = current, swaps = swaps, setups = setups,
		isMain = isMain, deals = deals, part = part, aspects = other, ideas = ideas, kept = kept, left = left,
		checkedGems = #candidates + #costly, checkedPairs = checkedPairs, skippedLineage = skippedLineage,
	}
end

function Upgrade.applySupports(params)
	local grp = build.skillsTab.socketGroupList[math.floor(num(params.groupIndex))]
	if not grp then error("Invalid groupIndex") end
	if type(params.gems) ~= "table" or #params.gems == 0 then error("No support gems to change.") end
	local gems, supports = {}, 0
	for i, gm in ipairs(grp.gemList) do gems[i] = gm end
	for _, g in ipairs(params.gems) do
		local gd = data.gems[tostring(g.gemId)]
		if not (gd and gd.grantedEffect and gd.grantedEffect.support) then error("Support gem not found: " .. tostring(g.gemId)) end
		local i = math.floor(num(g.gemIndex))
		if i < 1 or i > #gems + 1 then error("Invalid gem index") end
		gems[i] = newGemInstance(gd, g.level, g.quality or 0)
	end
	for _, gm in ipairs(gems) do
		local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
		if ge and ge.support then supports = supports + 1 end
	end
	if supports > 5 or #gems > 6 then error("A skill can hold at most 5 support gems.") end
	grp.gemList = gems
	build.skillsTab:ProcessSocketGroup(grp)
	build.skillsTab:AddUndoState()
end

-- ---------------------------------------------------------------------------
-- Spend My Points (F08)
-- ---------------------------------------------------------------------------

-- Runs work() with these passives changed, and always puts the tree back
function Upgrade.withTree(refunds, adds, work)
	local spec = build.spec
	local state, jewels = spec:CreateUndoState(), copyTable(spec.jewels, true)
	local ok, res = pcall(function()
		Upgrade.changeTree(refunds, adds)
		build.calcsTab:BuildOutput()
		return work()
	end)
	spec:RestoreUndoState(state)
	spec.jewels = jewels
	spec:BuildAllDependsAndPaths()
	build.calcsTab:BuildOutput()
	if not ok then error(res, 0) end
	return res
end

-- Refunds and then allocates with the same steps a player's clicks take, so the plan and the result are the same tree.
function Upgrade.changeTree(refunds, adds)
	local spec = build.spec
	local prevMode = spec.allocMode
	local state, jewels = spec:CreateUndoState(), copyTable(spec.jewels, true)
	spec.allocMode = 0
	local ok, err = pcall(function()
		for _, id in ipairs(refunds or {}) do
			local node = spec.nodes[tonumber(id)]
			if node and node.alloc and not isStartNode(node) then spec:DeallocNode(node) end
		end
		for _, id in ipairs(adds or {}) do
			local node = spec.nodes[tonumber(id)]
			if not (node and (node.alloc or node.path)) then error("That passive can no longer be reached. Make a new plan.", 0) end
			if not node.alloc then allocPassive(node) end
		end
	end)
	spec.allocMode = prevMode
	if not ok then
		-- Half a plan is not a plan: put the tree back as it was
		spec:RestoreUndoState(state)
		spec.jewels = jewels
		spec:BuildAllDependsAndPaths()
		error(err, 0)
	end
end

function Upgrade.nodeInfo(id, quiet)
	local n = build.spec.nodes[id]
	return { nodeId = id, name = stripColorCodes(n.dn or n.name or ""), type = n.type or "Normal", noChange = quiet and quiet[id] or nil }
end

function Upgrade.treePlans(params)
	local goal = tostring(params.goal or "balanced")
	if goal ~= "survive" and goal ~= "damage" and goal ~= "balanced" then error("Unknown goal: " .. goal) end
	local unspent = Upgrade.unspentPoints()
	local points = math.max(0, math.min(12, math.floor(tonumber(params.points) or unspent)))
	local maxRefund = math.max(0, math.min(8, math.floor(tonumber(params.refunds) or 0)))
	local spec = build.spec
	local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
	baseOut = baseOut or build.calcsTab.mainOutput
	-- With helpers in the build, damage means the whole build, not only the main skill. That takes longer, so there is a limit,
	-- and every passive gets a quick look first; only the best ones get the full one.
	local judge = Upgrade.wholeJudge(params)
	local FULL = 12
	local began, seconds = os.clock(), tonumber(params.treeSeconds) or 90
	local early = false
	local function late()
		early = early or judge ~= nil and os.clock() - began >= seconds
		return early
	end
	local function measure(out, tree, quick)
		local m = Upgrade.measure(out)
		if judge then m.dps = judge(tree, quick) end
		return m
	end
	local base, quickBase = measure(baseOut), judge and measure(baseOut, nil, true)
	local function scoreOf(out, tree, quick) return Upgrade.score(goal, quick and quickBase or base, measure(out, tree, quick)) end
	-- The passive of `list` with the best gain per point, as { id, gain, score, points }.
	-- treeOf(n) gives the change to try and its points, or nil. `known` keeps the gain of each one from the last look; a later step starts from those.
	local function bestOf(list, known, treeOf)
		local calc, out0 = build.calcsTab:GetMiscCalculator()
		local now = { [false] = scoreOf(out0) }
		local tries = {}
		local function look(x, quick)
			local ok, out = pcall(calc, x.tree)
			known[x.id] = false
			if not ok or not out or Upgrade.breaks(baseOut, out) then return false end
			if now[quick] == nil then now[quick] = scoreOf(out0, nil, quick) end
			x.score = scoreOf(out, x.tree, quick)
			x.gain = (x.score - now[quick]) / x.points
			known[x.id] = x.score - now[quick]
			return true
		end
		for i, n in ipairs(list) do
			local tree, points = treeOf(n)
			if tree then
				local x = { id = n.id, tree = tree, points = points, at = i }
				if not judge then tries[#tries + 1] = x
				elseif known[n.id] ~= nil or not late() then
					if known[n.id] then x.gain = known[n.id] / points end
					if known[n.id] == nil and look(x, true) or x.gain then tries[#tries + 1] = x end
				end
			end
		end
		if judge then table.sort(tries, function(a, b) if a.gain ~= b.gain then return a.gain > b.gain end return a.at < b.at end) end
		local best
		for i = 1, judge and math.min(FULL, #tries) or #tries do
			local x = tries[i]
			-- the list is in order of the last look, so the rest is not likely to win
			if judge and i > 5 and best and best.gain >= x.gain then break end
			if look(x, false) and (not best or x.gain > best.gain or (x.gain == best.gain and x.at < best.at)) then best = x end
		end
		return best
	end
	-- What earlier looks found. Supports and passives take turns, so the next turn starts from it.
	local known = params.known or { adds = {}, refunds = {} }
	local before = {}
	for id in pairs(spec.allocNodes) do before[id] = true end

	-- Rage and Glory a passive gives never show in the damage number, so a plan leaves those passives alone
	local ragePaid = num(baseOut.Rage) > 0
	local function feeds(n)
		for _, line in ipairs(n.sd or {}) do
			if line:find("Glory", 1, true) or (ragePaid and line:find("Rage", 1, true)) then return true end
		end
		return false
	end
	local function mayRefund(n)
		return n and not feeds(n) and not isStartNode(n) and (n.type == "Normal" or n.type == "Notable") and num(n.allocMode) == 0
			and (n.ascendancyName or "") == "" and not n.isQuestReward and n.isFreeAllocate == nil
	end

	-- Allocated notables the numbers do not react to. They can still help in ways PoB 2 does not count.
	local quiet, quietList = {}, {}
	for id in pairs(before) do
		local n = spec.nodes[id]
		if n and n.type == "Notable" and mayRefund(n) then
			local ok, out = pcall(calcFunc, { removeNodes = { [n] = true } })
			local m = ok and out and measure(out, { removeNodes = { [n] = true } }, true)
			if m and math.abs(pctDiff(m.dps, (quickBase or base).dps)) < 0.005 and math.abs(pctDiff(m.tough, base.tough)) < 0.005 and math.abs(pctDiff(m.hit, base.hit)) < 0.005 then
				quiet[id] = true
				quietList[#quietList + 1] = Upgrade.nodeInfo(id)
			end
		end
	end
	table.sort(quietList, function(a, b) return a.nodeId < b.nodeId end)

	-- The refunds that cost least for the chosen goal, tried one after another up to the limit
	local function cheapestRefunds()
		local list, left, never = {}, maxRefund, {}
		while left > 0 and not late() do
			local open = {}
			for id in pairs(spec.allocNodes) do
				local n = spec.nodes[id]
				if not never[id] and mayRefund(n) and n.depends and #n.depends <= left then open[#open + 1] = n end
			end
			table.sort(open, function(a, b) return a.id < b.id end)
			local best = bestOf(open, known.refunds, function(n)
				local rem = {}
				for _, d in ipairs(n.depends) do
					rem[d] = true
					if not mayRefund(d) then return nil end
				end
				return { removeNodes = rem }, #n.depends
			end)
			if not best then break end
			-- The real refund can take more than the listed nodes (weapon-set and orphaned ones)
			local gone = refundedNodes(spec.nodes[best.id])
			local legal = #gone <= left
			for _, id in ipairs(gone) do legal = legal and mayRefund(spec.nodes[id]) end
			if legal then
				spec:DeallocNode(spec.nodes[best.id])
				list[#list + 1] = { id = best.id, count = #gone }
				left = left - #gone
			else
				never[best.id] = true
			end
		end
		return list
	end

	-- Takes the notable with the best gain per point until the points are used
	local function spend(budget, skip)
		local adds = {}
		while budget > 0 and not (late() and #adds > 0) do
			local open = {}
			for _, n in ipairs(reachableNotables(math.min(budget, 7))) do
				if n.type == "Notable" and (n.ascendancyName or "") == "" and not skip[n.id] then open[#open + 1] = n end
			end
			local best = bestOf(open, known.adds, function(n)
				local add = {}
				for _, pn in ipairs(n.path) do add[pn] = true end
				return { addNodes = add }, #n.path
			end)
			if not best or best.gain <= 0.02 then break end
			allocPassive(spec.nodes[best.id])
			adds[#adds + 1] = best.id
			budget = budget - best.points
		end
		return adds, budget
	end

	-- Runs work() on the tree and always puts the tree back
	local function onTree(work)
		local state, jewels, prevMode = spec:CreateUndoState(), copyTable(spec.jewels, true), spec.allocMode
		spec.allocMode = 0
		local ok, a, b = pcall(work)
		spec.allocMode = prevMode
		spec:RestoreUndoState(state)
		spec.jewels = jewels
		spec:BuildAllDependsAndPaths()
		if not ok then error(a, 0) end
		return a, b
	end

	local function draft(refunds, skip)
		local budget, roots, noAgain = points, {}, {}
		for id in pairs(skip) do noAgain[id] = true end
		for _, r in ipairs(refunds) do
			budget = budget + r.count
			roots[#roots + 1] = r.id
			noAgain[r.id] = true
		end
		return onTree(function()
			for _, id in ipairs(roots) do
				if spec.nodes[id].alloc then spec:DeallocNode(spec.nodes[id]) end
			end
			return spend(budget, noAgain)
		end)
	end

	local plans, seen = {}, {}
	local function verify(refunds, adds)
		if #adds == 0 then return end
		local roots = {}
		for _, r in ipairs(refunds) do roots[#roots + 1] = r.id end
		local added, removed, after = {}, {}, nil
		local out = Upgrade.tryTree(function()
			Upgrade.changeTree(roots, adds)
			after = judge and judge() or nil
			for id in pairs(spec.allocNodes) do if not before[id] then added[#added + 1] = id end end
			for id in pairs(before) do if not spec.allocNodes[id] then removed[#removed + 1] = id end end
		end)
		table.sort(added)
		table.sort(removed)
		local key = table.concat(added, ",") .. "|" .. table.concat(removed, ",")
		if #added == 0 or #removed > maxRefund or #added > points + #removed or seen[key] then return end
		seen[key] = true
		local step = Upgrade.step(goal, baseOut, out, { id = "tree_" .. (#plans + 1), points = #added - #removed, wholeBefore = judge and base.dps or nil, wholeAfter = after, add = {}, remove = {}, apply = { refunds = roots, adds = adds } })
		if not step then return end
		for i, id in ipairs(added) do step.add[i] = Upgrade.nodeInfo(id) end
		for i, id in ipairs(removed) do step.remove[i] = Upgrade.nodeInfo(id, quiet) end
		plans[#plans + 1] = step
	end

	local refunds = maxRefund > 0 and onTree(cheapestRefunds) or {}
	local first = points > 0 and draft({}, {}) or {}
	verify({}, first)
	if #refunds > 0 then
		local adds, left = draft(refunds, {})
		-- Do not refund points the plan does not use
		while #refunds > 0 and left >= refunds[#refunds].count do
			left = left - refunds[#refunds].count
			table.remove(refunds)
		end
		verify(refunds, adds)
		if #first == 0 then first = adds end
	end
	if first[1] then
		verify(refunds, (draft(refunds, { [first[1]] = true })))
		if #plans < 3 and #refunds > 0 and points > 0 then verify({}, (draft({}, { [first[1]] = true }))) end
	end
	table.sort(plans, byScore)
	while #plans > 3 do table.remove(plans) end
	build.calcsTab:BuildOutput()
	return { goal = goal, points = points, refunds = maxRefund, unspentPoints = unspent, plans = plans, noChange = quietList, early = early or nil }
end

-- ---------------------------------------------------------------------------
-- Common party buffs (B23)
-- Lines exported by the bundled PoB 2 for a level 20 gem without any curse or mark effect bonus.
-- ---------------------------------------------------------------------------
Upgrade.PARTY_COMMON = {
	{ id = "elemental_weakness", label = "Elemental Weakness", detail = "Enemy has -59% to Fire, Cold and Lightning Resistance", curse = "Elemental Weakness\n100\nfalse\n-59|Skill:ElementalWeaknessPlayer|ElementalResist|BASE|-|-|type=GlobalEffect/effectType=Curse\n---" },
	{ id = "despair", label = "Despair", detail = "Enemy has -49% to Chaos Resistance", curse = "Despair\n100\nfalse\n-49|Skill:DespairPlayer|ChaosResist|BASE|-|-|type=GlobalEffect/effectType=Curse\n---" },
	{ id = "vulnerability", label = "Vulnerability", detail = "Hits ignore 19,210 of the enemy's Armour", curse = "Vulnerability\n100\nfalse\n19210|Skill:VulnerabilityPlayer|IgnoreArmour|BASE|-|-|type=GlobalEffect/effectType=Curse\n---" },
	{ id = "enfeeble", label = "Enfeeble", detail = "Enemy deals 29% less damage", curse = "Enfeeble\n100\nfalse\n-29|Skill:EnfeeblePlayer|Damage|MORE|-|-|type=GlobalEffect/effectType=Curse\n---" },
	{ id = "snipers_mark", label = "Sniper's Mark", detail = "+77% Critical Damage Bonus against the enemy", curse = "Sniper's Mark\n100\ntrue\n77|Skill:SnipersMarkPlayer|SelfCritMultiplier|BASE|-|-|type=GlobalEffect/effectType=Curse\n---" },
	{ id = "intimidated", label = "Enemy is Intimidated", detail = "Enemy takes 10% increased damage", cond = "Condition:Intimidated" },
	{ id = "unnerved", label = "Enemy is Unnerved", detail = "Enemy takes 10% increased Spell damage", cond = "Condition:Unnerved" },
}
Upgrade.CURSE_HEAD = "--- Curse Limit ---\n1"

-- The plain text around a block, so a tick never touches lines the player pasted
function Upgrade.findBlock(text, block)
	local from, to = ("\n" .. text .. "\n"):find("\n" .. block .. "\n", 1, true)
	return from, to and to - 2
end

function Upgrade.partyCommon(state)
	local list = {}
	for i, c in ipairs(Upgrade.PARTY_COMMON) do
		list[i] = { id = c.id, label = c.label, detail = c.detail, on = Upgrade.findBlock(c.curse and state.curses or state.enemyCond, c.curse or c.cond) ~= nil }
	end
	return list
end

function Upgrade.setPartyCommon(state, ids)
	local want = {}
	for _, id in ipairs(ids) do want[id] = true end
	for _, c in ipairs(Upgrade.PARTY_COMMON) do
		local key, block = c.curse and "curses" or "enemyCond", c.curse or c.cond
		local text = state[key]
		local from, to = Upgrade.findBlock(text, block)
		if want[c.id] and not from then
			if c.curse and text == "" then text = Upgrade.CURSE_HEAD end
			state[key] = (text == "" and "" or text .. (text:sub(-1) == "\n" and "" or "\n")) .. block
		elseif from and not want[c.id] then
			local head, tail = text:sub(1, math.max(0, from - 2)), text:sub(to + 2)
			text = head .. (head ~= "" and tail ~= "" and "\n" or "") .. tail
			state[key] = text == Upgrade.CURSE_HEAD and "" or text
		end
	end
	return state
end

-- ---------------------------------------------------------------------------
-- Plain names for changes (F06). Called before the change, while the old gem or passive can still be named.
-- ---------------------------------------------------------------------------
function Upgrade.changeName(cmd, params)
	params = params or {}
	local op = params.op
	local function group(i)
		local grp = build.skillsTab.socketGroupList[math.floor(num(i or params.groupIndex))]
		if not grp then return "skill group" end
		local first = grp.gemList and grp.gemList[1]
		return stripColorCodes((grp.label or ""):match("%S") and grp.label or grp.displayLabel or (first and first.nameSpec) or "skill group")
	end
	local function gem()
		local grp = build.skillsTab.socketGroupList[math.floor(num(params.groupIndex))]
		local gm = grp and grp.gemList[math.floor(num(params.gemIndex))]
		return gm and stripColorCodes(gm.nameSpec or "gem") or "gem"
	end
	local function newGem(id, name)
		local gd = id and data.gems[tostring(id)]
		return stripColorCodes(gd and gd.name or name or "gem")
	end
	local function item(raw)
		local ok, it = pcall(function() return itemSummary(parseOrWrapItemText(raw, params.slotName)) end)
		return ok and it.name ~= "" and it.name or "item"
	end
	local function bench()
		local it = build.itemsTab.items[math.floor(num(params.itemId))]
		return it and stripColorCodes(it.title or it.name or "item") or "item"
	end
	if cmd == "equip_item" then
		return "equipped " .. item(params.rawText)
	elseif cmd == "item_bench_action" then
		if op == "equip_existing" then return "equipped " .. bench() end
		if op == "save_raw" then return "stored " .. item(params.rawText) end
		if op == "delete_item" then return "deleted " .. bench() end
		if op == "toggle_slot_active" then return "turned " .. (params.active and "on " or "off ") .. tostring(params.slotName) end
		if op == "socket_jewel" then
			return params.rawText and ("socketed " .. item(params.rawText)) or num(params.itemId) > 0 and ("socketed " .. bench()) or "removed a jewel"
		end
	elseif cmd == "crafter_build_item" then
		return "crafted an item"
	elseif cmd == "set_weapon_set" then
		return "switched to Weapon Set " .. (({ "I", "II", "III" })[num(params.set)] or "I")
	elseif cmd == "set_config" then
		if params.notes ~= nil then return "edited notes" end
		if params.customMods ~= nil or params.customModsList ~= nil then return "edited custom modifiers" end
		if params.enemyIsBoss ~= nil then return "set the enemy to " .. (params.enemyIsBoss == "None" and "normal monsters" or tostring(params.enemyIsBoss)) end
		if params.options ~= nil or params.unset ~= nil then return "changed several settings" end
		for _, v in ipairs(ConfigOptions) do
			if v.var == params.key and v.label then
				local label = stripColorCodes(v.label):gsub("%s*:%s*$", "")
				if type(params.value) == "boolean" then return "turned " .. (params.value and "on" or "off") .. " \"" .. label .. "\"" end
				return "changed \"" .. label .. "\""
			end
		end
		return "changed a setting"
	elseif cmd == "skill_action" then
		if op == "select_main" then return "made " .. group() .. " the main skill" end
		if op == "toggle_group" then return "turned " .. (params.enabled and "on " or "off ") .. group() end
		if op == "toggle_gem" then return "turned " .. (params.enabled and "on " or "off ") .. gem() end
		if op == "create_group" then return "added skill group " .. stripColorCodes(tostring(params.label or "")) end
		if op == "delete_group" then return "deleted " .. group() end
		if op == "reorder_group" then return "moved " .. group(params.fromIndex) end
		if op == "rename_group" then return "renamed " .. group() end
		if op == "add_gem" then return "added " .. newGem(params.gemId, params.gemName) end
		if op == "remove_gem" then return "removed " .. gem() end
		if op == "replace_gem" then return "swapped " .. gem() .. " for " .. newGem(params.gemId, params.gemName) end
		if op == "set_gem_stats" then return "changed " .. gem() .. (params.level and (" to level " .. num(params.level)) or params.quality and (" to " .. num(params.quality) .. "% quality") or "") end
		if op == "bulk_gem_level_quality" then return "changed all gem levels" end
		if op == "paste_group" then return "pasted a skill group" end
		if op == "apply_support_plan" then
			if type(params.tree) == "table" then return "optimized supports and passives" end
			return params.one and "optimized supports for " .. group(((params.groups or {})[1] or {}).groupIndex) or "optimized all supports"
		end
		if op == "apply_supports" then
			local names = {}
			for i, g in ipairs(params.gems or {}) do names[i] = newGem(g.gemId) end
			return "added support " .. table.concat(names, " and ")
		end
		return "changed " .. group()
	elseif cmd == "tree_action" then
		if op == "apply_plan" then return "spent passive points" end
		if op == "migrate_version" then return "updated the tree to the newest patch" end
		if op == "set_alloc_mode" then return "changed the weapon set for new passives" end
		local n = build.spec.nodes[num(params.nodeId)]
		local name = n and stripColorCodes(n.dn or n.name or "") or "a passive"
		if op == "toggle" then return (n and n.alloc and "refunded " or "allocated ") .. name end
		if op == "set_attribute" then return "set an attribute passive to " .. tostring(params.attribute) end
		return "changed " .. name
	elseif cmd == "wizard" then
		return ({ skill = "chose a main skill", supports = "chose supports", tree = "planned the passive tree", gear = "set gear targets", stages = "made leveling stages", adopt = "chose the build that lasts longer" })[op] or "checked requirements"
	elseif cmd == "set_character" then
		if params.classId ~= nil then return "changed class" end
		if params.ascendClassId ~= nil then return "changed ascendancy" end
		if params.level ~= nil then return "set level to " .. num(params.level) end
		return "renamed the build"
	elseif cmd == "set_loadout" then
		return "switched stage" .. (params.name and (" to " .. stripColorCodes(tostring(params.name))) or "")
	elseif cmd == "manage_sets" then
		local verb = ({ new_loadout = "added", copy_loadout = "copied", rename_loadout = "renamed", delete_loadout = "deleted" })[op] or "changed"
		return verb .. " a stage"
	elseif cmd == "party_action" then
		return op == "clear" and "cleared party buffs" or "changed party buffs"
	elseif cmd == "merge_character_json" then
		return "synced your character"
	end
end

-- ---------------------------------------------------------------------------
-- Guided New Build (F09) and Leveling Stages (F10)
-- ---------------------------------------------------------------------------
Upgrade.W = {
	MARK = "pathtuneStageLevel", -- saved with a stage's settings: the level the stage is made for
	MAIN = "pathtuneStageSkill", -- the place of the stage's main skill in its skill list, which PoB 2 keeps only once per build
	ORDER = "pathtunePassiveOrder", -- saved with the final stage: passives in the order to take them
	SUPPORT_LEVEL = { 1, 16, 33, 45, 55 }, -- level from which uncut support gems of each tier drop (poe2db)
	ATTRS = { { "Str", "Strength", "reqStr", "str" }, { "Dex", "Dexterity", "reqDex", "dex" }, { "Int", "Intelligence", "reqInt", "int" } },
}

function Upgrade.W.act(level)
	local index = 1
	for i, act in ipairs(build.acts or {}) do
		if level >= act.level then index = i end
	end
	return index
end

-- Passive points at a level, with the quest points PoB 2 expects by then
function Upgrade.W.pointsAt(level)
	local act = (build.acts or {})[Upgrade.W.act(level)]
	return level - 1 + num(act and act.questPoints)
end

function Upgrade.W.setLevel(level)
	build.characterLevel = level
	build.characterLevelAutoMode = false
	build.configTab.input.resistancePenalty = -10 * (Upgrade.W.act(level) - 1)
	build.configTab:BuildModList()
end

-- PoB 2 does not say at which level each quest reward comes, so they only count from its last act on
function Upgrade.W.questsDone()
	local acts = build.acts or {}
	return #acts > 0 and num(build.characterLevel) >= num(acts[#acts].level)
end

-- Takes the quest rewards that have no choice. Which of the others to take is up to the player.
function Upgrade.W.questRewards()
	if not Upgrade.W.questsDone() then return end
	local spec = build.spec
	for id, n in pairs(spec.nodes) do
		if n.isQuestReward and not n.alloc and #(n.options or {}) == 0 then
			n.alloc, n.allocMode = true, 0
			spec.allocNodes[id] = n
		end
	end
	spec:BuildAllDependsAndPaths()
end

function Upgrade.W.calc()
	build.calcsTab:BuildOutput()
	return build.calcsTab.mainOutput
end

function Upgrade.W.ownGems(grp)
	if grp.source then return {} end
	local list = {}
	for i, gm in ipairs(grp.gemList or {}) do
		if gm.gemData and gm.gemData.grantedEffect and not gm.fromItem and not gm.fromNode and not gm.fromTree then
			list[#list + 1] = { index = i, gem = gm, data = gm.gemData, support = gm.gemData.grantedEffect.support == true }
		end
	end
	return list
end

-- Highest gem level the character level allows, and the highest its attributes allow too. A gem cannot be cut below its tier.
function Upgrade.W.gemLevel(gd)
	local out, levels = build.calcsTab.mainOutput or {}, gd.grantedEffect.levels
	local byLevel, legal
	for lvl = math.max(1, num(gd.Tier)), math.min(#levels, num(gd.naturalMaxLevel) > 0 and gd.naturalMaxLevel or 20) do
		local req = levels[lvl] and num(levels[lvl].levelRequirement) or math.huge
		if req <= num(build.characterLevel) then
			byLevel = lvl
			local ok = true
			for _, a in ipairs(Upgrade.W.ATTRS) do
				if calcLib.getGemStatRequirement(req, num(gd[a[3]]), false) > num(out[a[1]]) then ok = false end
			end
			if ok then legal = lvl end
		end
	end
	return byLevel, legal
end

-- Everything the character cannot use yet, in plain words. Empty means the build is legal for its level.
function Upgrade.W.unmet()
	local out, level, list = build.calcsTab.mainOutput or {}, num(build.characterLevel), {}
	for _, a in ipairs(Upgrade.W.ATTRS) do
		local short = num(out["Req" .. a[1]]) - num(out[a[1]])
		if short > 0 then list[#list + 1] = string.format("Needs %d more %s.", math.ceil(short), a[2]) end
	end
	if num(out.SpiritUnreserved) < 0 then list[#list + 1] = string.format("Needs %d more Spirit.", -num(out.SpiritUnreserved)) end
	local used, asc, _, _, w1, w2, w3 = build.spec:CountAllocNodes()
	local shared = num(w1) + num(w2) + num(w3) - math.max(num(w1), num(w2), num(w3))
	local over = num(used) - shared - num(out.ExtraPoints) - Upgrade.W.pointsAt(level)
	if over > 0 then list[#list + 1] = string.format("Uses %d more passive points than level %d gives.", over, level) end
	if num(asc) > 8 then list[#list + 1] = "Uses more than 8 ascendancy points." end
	for _, grp in ipairs(build.skillsTab.socketGroupList) do
		local supports = 0
		for _, g in ipairs(Upgrade.W.ownGems(grp)) do
			local name = stripColorCodes(g.data.name)
			if g.support then
				supports = supports + 1
				local tier = Upgrade.W.SUPPORT_LEVEL[num(g.data.Tier)]
				if tier and tier > level then list[#list + 1] = string.format("%s drops from level %d.", name, tier) end
			else
				local ld = g.data.grantedEffect.levels[num(g.gem.level)]
				if ld and num(ld.levelRequirement) > level then
					list[#list + 1] = string.format("%s level %d needs character level %d.", name, num(g.gem.level), num(ld.levelRequirement))
				elseif num(g.gem.level) < num(g.data.Tier) then
					list[#list + 1] = string.format("%s cannot be lower than gem level %d.", name, num(g.data.Tier))
				end
			end
		end
		if supports > 5 then list[#list + 1] = "A skill holds at most 5 supports." end
	end
	for _, eq in ipairs(Upgrade.equipped()) do
		local req = eq.item and num(eq.item.requirements.level) or 0
		if req > level then list[#list + 1] = string.format("The %s needs level %d.", eq.slot, req) end
	end
	return list
end

-- Which of the four play styles a skill belongs to
function Upgrade.W.kindOf(gd)
	local t = gd.tags or {}
	if t.minion then return "minions" end
	if t.attack then return t.melee and "melee" or "ranged" end
	return t.spell and "spells" or nil
end

function Upgrade.W.weaponTypes(gd)
	local kind, list = Upgrade.W.kindOf(gd), {}
	for t, ok in pairs(type(gd.grantedEffect.weaponTypes) == "table" and gd.grantedEffect.weaponTypes or {}) do
		if ok and SLOT_TO_BASE_TYPES[t] then list[#list + 1] = t end
	end
	table.sort(list)
	if #list > 0 then return list end
	if kind == "minions" then return { "Sceptre" } end
	return kind == "spells" and { "Wand", "Staff" } or {}
end

-- The strongest bases of a type the character can wear now, highest level first. Runeforged and Runemastered
-- bases are left out: they are made with a special craft and do not simply drop.
function Upgrade.W.bases(types, limit)
	local out, list, seen = build.calcsTab.mainOutput or {}, {}, {}
	for _, b in pairs(data.itemBases) do
		if types[b.type] and not b.hidden and not (b.tags and b.tags.not_for_sale) and (b.name or "") ~= "" and not b.name:find("^Rune%a+ed ") and not seen[b.name] and num(b.req and b.req.level) <= num(build.characterLevel) then
			local ok = true
			for _, a in ipairs(Upgrade.W.ATTRS) do
				if num(b.req and b.req[a[4]]) > num(out[a[1]]) then ok = false end
			end
			if ok then
				seen[b.name] = true
				list[#list + 1] = { name = b.name, base = b, level = num(b.req and b.req.level) }
			end
		end
	end
	table.sort(list, function(a, b)
		if a.level ~= b.level then return a.level > b.level end
		return a.name < b.name
	end)
	while #list > limit do table.remove(list) end
	return list
end

function Upgrade.W.itemText(base, title, lines)
	local implicits = {}
	for line in tostring(base.implicit or ""):gmatch("[^\n]+") do implicits[#implicits + 1] = interpolateModRanges(line, 50) end
	local text = { title and "Rarity: RARE" or "Rarity: NORMAL" }
	if title then text[#text + 1] = title end
	text[#text + 1] = base.name
	if title and num(base.socketLimit) > 0 then text[#text + 1] = "Sockets: S" end
	text[#text + 1] = "Implicits: " .. #implicits
	for _, l in ipairs(implicits) do text[#text + 1] = l end
	for _, l in ipairs(lines or {}) do text[#text + 1] = l end
	return table.concat(text, "\n")
end

function Upgrade.W.setNote(slot, note)
	build.itemsTab.slots[slot].note = note
	build.itemsTab.activeItemSet[slot].note = note
end

function Upgrade.W.unequip(slot)
	local ctrl = build.itemsTab.slots[slot]
	local id = num(ctrl.selItemId)
	ctrl:SetSelItemId(0)
	build.itemsTab.activeItemSet[slot].selItemId = 0
	Upgrade.W.setNote(slot, nil)
	if id == 0 then return end
	for _, set in pairs(build.itemsTab.itemSets) do
		for _, s in pairs(set) do
			if type(s) == "table" and s.selItemId == id then return end
		end
	end
	if build.itemsTab.items[id] then build.itemsTab:DeleteItem(build.itemsTab.items[id], true) end
end

function Upgrade.W.equip(slot, raw)
	Upgrade.W.unequip(slot)
	local item = new("Item"):Item(raw)
	if not item.base then error("Unknown item base.") end
	build.itemsTab:AddItem(item, true)
	build.itemsTab.slots[slot]:SetSelItemId(item.id)
	build.itemsTab.activeItemSet[slot].selItemId = item.id
	build.itemsTab:PopulateSlots()
	return item
end

-- A plain weapon that fits the skill: the one that measures best. PoB 2 counts one part of a skill at a time and starts with the
-- first, so of the parts that hit one enemy on every use (engine/skill_parts.json) the strongest is chosen.
function Upgrade.W.bestWeapon(gd)
	local ge, grp = gd.grantedEffect, build.skillsTab.socketGroupList[build.mainSocketGroup]
	local gem = grp and grp.gemList[1]
	local parts = Upgrade.skillParts(ge)
	if not parts or not gem or gem.gemData ~= gd then return Upgrade.W.weaponFor(gd) end
	local best, bestSet
	for _, i in ipairs(parts) do
		gem.statSet = { index = i, [ge.id] = i }
		Upgrade.W.calc()
		local w = Upgrade.W.weaponFor(gd)
		if w and (not best or w.dps > best.dps * 1.0001) then best, bestSet = w, gem.statSet end
	end
	gem.statSet = bestSet
	Upgrade.W.calc()
	return best
end

-- The part of a skill that is counted, for skills that have more than one
function Upgrade.W.partOf(gem)
	local ge = gem and gem.gemData and gem.gemData.grantedEffect
	if not ge or #(ge.statSets or {}) < 2 then return nil end
	local set = ge.statSets[gem.statSet and (gem.statSet[ge.id] or gem.statSet.index) or 1]
	return set and set.label
end

function Upgrade.W.weaponFor(gd)
	local calcFunc = build.calcsTab:GetMiscCalculator()
	local best
	for _, t in ipairs(Upgrade.W.weaponTypes(gd)) do
		for _, b in ipairs(Upgrade.W.bases(SLOT_TO_BASE_TYPES[t], 3)) do
			local raw = Upgrade.W.itemText(b.base)
			local ok, out = pcall(function() return calcFunc({ repSlotName = "Weapon 1", repItem = new("Item"):Item(raw) }) end)
			local dps = ok and out and dpsOf(out) or 0
			if not best or dps > best.dps * 1.0001 then best = { dps = dps, raw = raw, name = b.name, out = ok and out or {} } end
		end
	end
	return best
end

function Upgrade.W.setSkill(gd, level)
	local tab = build.skillsTab
	for i = #tab.socketGroupList, 1, -1 do
		if not tab.socketGroupList[i].source then table.remove(tab.socketGroupList, i) end
	end
	local byLevel, legal = Upgrade.W.gemLevel(gd)
	local grp = {
		label = "", enabled = true, includeInFullDPS = false, groupCount = 1, mainActiveSkill = 1, mainActiveSkillCalcs = 1,
		gemList = { newGemInstance(gd, level or legal or byLevel, 0) },
	}
	table.insert(tab.socketGroupList, 1, grp)
	tab:ProcessSocketGroup(grp)
	Upgrade.W.focus(grp)
	return grp
end

-- Items can add skill groups of their own, so the main skill is found again after every change
function Upgrade.W.focus(grp)
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		if g == grp then
			build.mainSocketGroup = i
			build.calcsTab.input.skill_number = i
		end
	end
	return Upgrade.W.calc()
end

-- Damaging skills of one play style, measured with a plain weapon. legalOnly also asks for the attributes the character has now.
function Upgrade.W.rankSkills(kind, legalOnly)
	local found, seen = {}, {}
	for id, gd in pairs(data.gems) do
		local ge = gd.grantedEffect
		local k = ge and not ge.support and num(gd.Tier) > 0 and not gd.hidden and Upgrade.W.kindOf(gd)
		if k and (not kind or k == kind) then
			local prev = seen[gd.name]
			if not prev or tostring(id) < tostring(prev.id) then seen[gd.name] = { id = id, data = gd, kind = k } end
		end
	end
	for _, c in pairs(seen) do found[#found + 1] = c end
	table.sort(found, function(a, b) return tostring(a.id) < tostring(b.id) end)
	local tab, savedGroups, savedMain = build.skillsTab, build.skillsTab.socketGroupList, build.mainSocketGroup
	local cls, list = build.spec.curClass, {}
	local ok, err = pcall(function()
		for _, c in ipairs(found) do
			local gd = c.data
			local byLevel, legal = Upgrade.W.gemLevel(gd)
			local level = legalOnly and legal or not legalOnly and byLevel
			if level then
				tab.socketGroupList = {}
				Upgrade.W.setSkill(gd, level)
				local w = Upgrade.W.bestWeapon(gd)
				local spirit = w and num(w.out.SpiritUnreserved) or 0
				if w and w.dps > 0 and spirit >= 0 then
					local main = Upgrade.W.ATTRS[1]
					for _, a in ipairs(Upgrade.W.ATTRS) do if num(gd[a[3]]) > num(gd[main[3]]) then main = a end end
					list[#list + 1] = {
						gemId = tostring(c.id), name = stripColorCodes(gd.name), kind = c.kind, level = level, dps = w.dps, part = Upgrade.W.partOf(tab.socketGroupList[1].gemList[1]), weapon = w.name,
						tags = gd.tagString or "", detail = stripColorCodes(gd.grantedEffect.description or ""),
						attribute = main[2], fits = num(cls["base_" .. main[4]]) >= 11,
						-- These measure high but do little until another skill sets them up
						setup = (gd.tagString or ""):find("Payoff") ~= nil or (gd.tagString or ""):find("Detonator") ~= nil or (gd.tagString or ""):find("Conditional") ~= nil,
					}
				end
			end
		end
	end)
	tab.socketGroupList = savedGroups
	build.mainSocketGroup = savedMain
	build.calcsTab.input.skill_number = savedMain
	Upgrade.W.calc()
	if not ok then error(err, 0) end
	table.sort(list, function(a, b)
		if a.fits ~= b.fits then return a.fits end
		if a.setup ~= b.setup then return b.setup end
		if a.dps ~= b.dps then return a.dps > b.dps end
		return a.gemId < b.gemId
	end)
	return list
end

-- Adds the support that measures best until the skill holds `limit` of them
function Upgrade.W.pickSupports(grp, limit, legalOnly)
	local picked, checked = {}, 0
	while true do
		local out0 = Upgrade.W.focus(grp)
		local active = findActiveSkillForGroup(grp)
		local have = {}
		for _, g in ipairs(Upgrade.W.ownGems(grp)) do if g.support then have[#have + 1] = g.data.grantedEffect end end
		if not active or #have >= limit then break end
		local base, best, tested = Upgrade.measure(out0), nil, 0
		for id, gd in pairs(data.gems) do
			local ge = gd.grantedEffect
			local tier = num(gd.Tier)
			if ge and ge.support and tier > 0 and not gd.hidden and not (gd.tags and gd.tags.lineage) and (Upgrade.W.SUPPORT_LEVEL[tier] or 999) <= num(build.characterLevel) then
				local ok, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, active)
				local clash = not (ok and fits) or #Upgrade.needs(ge, active) > 0
				for _, h in ipairs(have) do clash = clash or Upgrade.sameFamily(ge, h) end
				if not clash then
					tested = tested + 1
					local out = Upgrade.tryGems(grp, { [#grp.gemList + 1] = newGemInstance(gd, 1, 0) })
					if out and num(out.SpiritUnreserved) >= math.min(0, num(out0.SpiritUnreserved)) then
						local short = false
						for _, a in ipairs(Upgrade.W.ATTRS) do
							local req = num(out["Req" .. a[1]])
							if legalOnly and req > num(out[a[1]]) and req > num(out0["Req" .. a[1]]) then short = true end
						end
						local gain = pctDiff(dpsOf(out), base.dps)
						if not short and gain > 0.5 and (not best or gain > best.gain or (gain == best.gain and tostring(id) < best.gemId)) then
							best = { gemId = tostring(id), data = gd, gain = gain, before = base.dps, after = dpsOf(out) }
						end
					end
				end
			end
		end
		checked = math.max(checked, tested)
		if not best then break end
		grp.gemList[#grp.gemList + 1] = newGemInstance(best.data, 1, 0)
		build.skillsTab:ProcessSocketGroup(grp)
		picked[#picked + 1] = { gemId = best.gemId, name = stripColorCodes(best.data.name), gain = best.gain, before = best.before, after = best.after }
	end
	return picked, checked
end

function Upgrade.W.mainGroup()
	return build.skillsTab.socketGroupList[math.floor(num(build.mainSocketGroup))]
end

function Upgrade.W.mainGem()
	local grp = Upgrade.W.mainGroup()
	for _, g in ipairs(grp and Upgrade.W.ownGems(grp) or {}) do
		if not g.support then return g, grp end
	end
end

-- Raises or lowers skill gems to the highest level the character can use. maxLevels keeps a stage at or below the final build.
function Upgrade.W.refit(maxLevels)
	Upgrade.W.calc()
	for _, grp in ipairs(build.skillsTab.socketGroupList) do
		for _, g in ipairs(Upgrade.W.ownGems(grp)) do
			if not g.support then
				local byLevel, legal = Upgrade.W.gemLevel(g.data)
				local want = legal or math.max(1, num(g.data.Tier))
				if maxLevels and maxLevels[g.data.name] then want = math.min(want, maxLevels[g.data.name]) end
				if g.gem.level ~= want then
					g.gem.level = want
					build.skillsTab:ProcessSocketGroup(grp)
				end
			end
		end
	end
	return Upgrade.W.calc()
end

-- The first attribute an item needs more of than the character has
function Upgrade.W.tooHeavy(item, out)
	local req = item.requirements
	for i, key in ipairs({ "str", "dex", "int" }) do
		local a = Upgrade.W.ATTRS[i]
		if num(req[key .. "Mod"] or req[key]) > num(out[a[1]]) then return a[2] end
	end
end

-- Makes the build legal: free points go to missing attributes first, then the last support that asks too much is left out.
function Upgrade.W.makeLegal(mayTakePoints, maxLevels)
	local notes, taken = {}, 0
	for _ = 1, 60 do
		local out = Upgrade.W.refit(maxLevels)
		local short
		for _, a in ipairs(Upgrade.W.ATTRS) do
			if num(out["Req" .. a[1]]) > num(out[a[1]]) then short = a break end
		end
		if not short then
			-- Skills that stay on use Spirit, and Spirit comes from quests and gear: the last one goes first
			if num(out.SpiritUnreserved) >= 0 then break end
			local main, dropped = Upgrade.W.mainGroup(), nil
			for gi = #build.skillsTab.socketGroupList, 1, -1 do
				local grp = build.skillsTab.socketGroupList[gi]
				for _, g in ipairs(grp ~= main and not dropped and Upgrade.W.ownGems(grp) or {}) do
					if not dropped and grp.enabled and not g.support and g.data.grantedEffect.skillTypes[SkillType.HasReservation] then
						dropped = stripColorCodes(g.data.name)
						table.remove(build.skillsTab.socketGroupList, gi)
					end
				end
			end
			if not dropped then break end
			Upgrade.W.focus(main)
			notes[#notes + 1] = string.format("Left out %s: it needs more Spirit.", dropped)
			goto continue
		end
		local node
		if mayTakePoints then
			local free = Upgrade.unspentPoints()
			for _, n in pairs(build.spec.nodes) do
				if n.isAttribute and not n.alloc and n.path and #n.path <= free and not (n.ascendancyName and n.ascendancyName ~= "") then
					if not node or #n.path < #node.path or (#n.path == #node.path and n.id < node.id) then node = n end
				end
			end
		end
		if node then
			taken = taken + #node.path
			allocPassive(node)
		else
			local dropped
			for gi = #build.skillsTab.socketGroupList, 1, -1 do
				local grp = build.skillsTab.socketGroupList[gi]
				local gems = Upgrade.W.ownGems(grp)
				for i = #gems, 1, -1 do
					if not dropped and gems[i].support and num(gems[i].data[short[3]]) > 0 then
						dropped = stripColorCodes(gems[i].data.name)
						table.remove(grp.gemList, gems[i].index)
						build.skillsTab:ProcessSocketGroup(grp)
					end
				end
			end
			-- With no support to leave out, it is an item that asks for too much
			if not dropped then
				for _, slotName in ipairs(Upgrade.W.GEAR) do
					local ctrl = build.itemsTab.slots[slotName]
					local item = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
					if not dropped and item and Upgrade.W.tooHeavy(item, out) == short[2] then
						dropped = item.name
						Upgrade.W.unequip(slotName)
					end
				end
			end
			if not dropped then break end
			notes[#notes + 1] = string.format("Left out %s: it needs more %s.", dropped, short[2])
		end
		::continue::
	end
	if taken > 0 then table.insert(notes, 1, string.format("Put %d passive points on attributes, which your gems need.", taken)) end
	return notes
end

-- A new build needs some damage whatever the goal, so the safe plan counts a part of it too
function Upgrade.W.score(goal, base, new)
	local score = Upgrade.score(goal, base, new)
	return goal == "survive" and score * 0.6 + math.max(0, pctDiff(new.dps, base.dps)) * 0.25 or score
end

-- Spends the points of the character's level, always on the notable that gains most per point right now
function Upgrade.W.growTree(goal, maxLevels)
	local spec, names = build.spec, {}
	local grp = Upgrade.W.mainGroup()
	local function best(limit, asc)
		local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
		baseOut = baseOut or build.calcsTab.mainOutput
		local base, pick = Upgrade.measure(baseOut), nil
		for _, n in ipairs(reachableNotables(limit)) do
			if n.type == "Notable" and ((n.ascendancyName or "") ~= "") == asc then
				local add = {}
				for _, pn in ipairs(n.path) do add[pn] = true end
				local ok, out = pcall(calcFunc, { addNodes = add })
				if ok and out and not Upgrade.breaks(baseOut, out) then
					local gain = Upgrade.W.score(goal, base, Upgrade.measure(out)) / #n.path
					if gain > 0.02 and (not pick or gain > pick.gain) then pick = { node = n, gain = gain } end
				end
			end
		end
		return pick
	end
	for _, asc in ipairs({ true, false }) do
		while true do
			if grp then Upgrade.W.focus(grp) end
			Upgrade.W.refit(maxLevels)
			local _, ascUsed = spec:CountAllocNodes()
			local left = asc and 8 - num(ascUsed) or Upgrade.unspentPoints()
			local pick = left > 0 and (best(math.min(left, 7), asc) or (left > 7 and best(math.min(left, 14), asc)))
			if not pick then break end
			allocPassive(pick.node)
			names[#names + 1] = { nodeId = pick.node.id, name = stripColorCodes(pick.node.dn or ""), ascendancy = asc or nil }
		end
	end
	return names
end

-- The note of a slot: what to look for, most important first
function Upgrade.W.targetNote(t)
	local text = { t.baseName .. " or better" }
	for i, w in ipairs(t.stats) do text[#text + 1] = i .. ". " .. w.line end
	if t.rune then text[#text + 1] = "Rune: " .. t.rune end
	t.note = table.concat(text, "\n")
	Upgrade.W.setNote(t.slotName, t.note)
end

Upgrade.W.GEAR = { "Weapon 1", "Weapon 2", "Body Armour", "Helmet", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt" }

function Upgrade.W.slotTypes(slot)
	if slot == "Weapon 1" then
		local ctrl = build.itemsTab.slots[slot]
		local cur = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
		if cur and cur.base then return { [cur.base.type] = true } end
		local g = Upgrade.W.mainGem()
		local types = g and Upgrade.W.weaponTypes(g.data) or {}
		return types[1] and SLOT_TO_BASE_TYPES[types[1]] or nil
	elseif slot == "Weapon 2" then
		if checkOffhandOccupiedBy2H(slot) then return nil end
		local ctrl = build.itemsTab.slots["Weapon 1"]
		local main = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
		local t = main and main.base and main.base.type
		if t == "Bow" then return SLOT_TO_BASE_TYPES["Quiver"] end
		if not t then return nil end
		return (t == "Wand" or t == "Sceptre") and SLOT_TO_BASE_TYPES["Focus"] or SLOT_TO_BASE_TYPES["Shield"]
	end
	return SLOT_TO_BASE_TYPES[slot]
end

-- One example item for each slot: a base the character can wear and four modifiers from PoB 2's own list at a middle roll
function Upgrade.W.gearTargets(goal, onlyEmpty)
	local pool, targets = Upgrade.modPool(true), {}
	for _, slot in ipairs(Upgrade.W.GEAR) do
		local ctrl = build.itemsTab.slots[slot]
		local types = Upgrade.W.slotTypes(slot)
		local cur = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
		if types and not (onlyEmpty and cur and cur.rarity ~= "NORMAL") then
			local grp = Upgrade.W.mainGroup()
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			baseOut = baseOut or build.calcsTab.mainOutput
			local title = "Target " .. slot
			local function try(raw)
				local ok, out = pcall(function() return calcFunc({ repSlotName = slot, repItem = new("Item"):Item(raw) }) end)
				return ok and out or nil
			end
			local base, bestScore
			local measured = Upgrade.measure(baseOut)
			for _, b in ipairs(Upgrade.W.bases(types, 12)) do
				local out = try(Upgrade.W.itemText(b.base, title))
				local score = out and Upgrade.score(slot == "Weapon 1" and "damage" or "survive", measured, Upgrade.measure(out))
				if score and (not base or score > bestScore + 0.0001) then base, bestScore = b, score end
			end
			if base then
				local rolls = Upgrade.bestRolls(pool, base.base)
				local lines, wanted, groups, kinds = {}, {}, {}, { Prefix = 0, Suffix = 0 }
				local function take(hash, m)
					lines[#lines + 1] = interpolateModRanges(m[1], 50)
					wanted[#wanted + 1] = { hash = tostring(hash), line = lines[#lines] }
					groups[m.group or hash] = true
					kinds[m.type] = kinds[m.type] + 1
					rolls[hash] = nil
				end
				-- Boots without movement speed are not worth wearing, and PoB 2's damage and defence numbers do not show that
				if slot == "Boots" and rolls[2250533757] then take(2250533757, rolls[2250533757]) end
				-- An attribute the main skill still needs for its next gem levels comes before more damage
				local g = Upgrade.W.mainGem()
				local byLevel = g and Upgrade.W.gemLevel(g.data)
				if byLevel then
					local req = num(g.data.grantedEffect.levels[byLevel].levelRequirement)
					for i, a in ipairs(Upgrade.W.ATTRS) do
						local hash = ({ 4080418644, 3261801346, 328541901 })[i]
						if #lines < 4 and rolls[hash] and calcLib.getGemStatRequirement(req, num(g.data[a[3]]), false) > num(baseOut[a[1]]) then take(hash, rolls[hash]) end
					end
				end
				-- Then the elemental resistances, lowest first, until they reach 75%
				if not slot:find("^Weapon") then
					local worn = try(Upgrade.W.itemText(base.base, title, lines)) or baseOut
					local res = {}
					for i, e in ipairs({ "Fire", "Cold", "Lightning" }) do
						res[i] = { hash = ({ 3372524247, 4220027924, 1671376347 })[i], total = num(worn[e .. "ResistTotal"] or worn[e .. "Resist"]) }
					end
					table.sort(res, function(a, b)
						if a.total ~= b.total then return a.total < b.total end
						return a.hash < b.hash
					end)
					for i = 1, 2 do
						if #lines < 4 and res[i].total < 75 and rolls[res[i].hash] and kinds.Suffix < 3 then take(res[i].hash, rolls[res[i].hash]) end
					end
				end
				-- Room the goal has no use for goes to staying alive
				local aims = { slot == "Weapon 1" and "damage" or goal, "survive" }
				while #lines < 4 do
					local out0 = try(Upgrade.W.itemText(base.base, title, lines))
					local m0, pick = Upgrade.measure(out0), nil
					for hash, m in pairs(rolls) do
						if not groups[m.group or hash] and kinds[m.type] < 3 then
							local with = {}
							for i, l in ipairs(lines) do with[i] = l end
							with[#with + 1] = interpolateModRanges(m[1], 50)
							local out = try(Upgrade.W.itemText(base.base, title, with))
							local score = out and Upgrade.W.score(aims[1], m0, Upgrade.measure(out)) or 0
							if score > 0.05 and (not pick or score > pick.score or (score == pick.score and hash < pick.hash)) then pick = { hash = hash, mod = m, score = score } end
						end
					end
					if pick then take(pick.hash, pick.mod) else table.remove(aims, 1) end
					if #aims == 0 then break end
				end
				Upgrade.W.equip(slot, Upgrade.W.itemText(base.base, title, lines))
				if grp then Upgrade.W.focus(grp) end
				Upgrade.W.refit()
				targets[#targets + 1] = { slotName = slot, baseName = base.name, stats = wanted }
			end
		end
	end
	-- Runes for the one socket every example item has
	local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
	for _, s in ipairs(Upgrade.runes(goal, calcFunc, baseOut or build.calcsTab.mainOutput)) do
		for _, t in ipairs(targets) do
			if t.slotName == s.slotName and s.emptySocket then
				Upgrade.W.equip(s.slotName, s.apply.rawText)
				t.rune = s.title:match("^Put a (.-) in your")
			end
		end
	end
	for _, t in ipairs(targets) do Upgrade.W.targetNote(t) end
	local grp = Upgrade.W.mainGroup()
	if grp then Upgrade.W.focus(grp) end
	return targets
end

Upgrade.W.ATTR_HASH = { ["4080418644"] = true, ["3261801346"] = true, ["328541901"] = true } -- "+# to" one attribute

-- An attribute line can cost a slot its best modifier. Moves each one to the slot where the build loses least by it.
-- Nothing may leave the build illegal, take a resistance below where it has to be, or make it easier to kill than `first`.
function Upgrade.W.moveAttributes(goal, targets, first)
	local W, tab, calcs = Upgrade.W, build.itemsTab, build.calcsTab.calcs
	local pool, slots = Upgrade.modPool(true), {}
	for _, t in ipairs(targets) do
		local id = num(tab.slots[t.slotName].selItemId)
		local item = id > 0 and tab.items[id]
		if item and item.base then
			local s = { target = t, id = id, raw = item:BuildRaw(), list = {}, by = {}, seen = {} }
			for hash, m in pairs(Upgrade.bestRolls(pool, item.base)) do
				local mod = { hash = tostring(hash), line = interpolateModRanges(m[1], 50), group = m.group or tostring(hash), type = m.type }
				s.by[mod.hash] = mod
				s.list[#s.list + 1] = mod
			end
			table.sort(s.list, function(a, b) return a.hash < b.hash end)
			s.stats, s.start = {}, {}
			for i, w in ipairs(t.stats) do s.stats[i] = s.by[w.hash]; s.start[i] = w.line end
			if #s.stats == #t.stats then slots[#slots + 1] = s end
		end
	end
	-- The item with other modifiers. Whole lines are replaced, so runes and implicits stay.
	local function rawOf(s, stats)
		local out, used = {}, {}
		for line in (s.raw .. "\n"):gmatch("([^\n]*)\n") do
			for i, was in ipairs(s.start) do
				if not used[i] and line == was then used[i] = true; line = stats[i].line; break end
			end
			out[#out + 1] = line
		end
		for i in ipairs(s.start) do if not used[i] then return nil end end
		return table.concat(out, "\n")
	end
	local function itemOf(s, stats)
		local key = {}
		for i, m in ipairs(stats) do key[i] = m.hash end
		key = table.concat(key, " ")
		if s.seen[key] == nil then
			local raw = rawOf(s, stats)
			local item = raw and new("Item"):Item(raw)
			if item then item.id = s.id end
			s.seen[key] = item or false
		end
		return s.seen[key]
	end
	local function measure(plan)
		local kept, ok, env = {}, true, nil
		for s, stats in pairs(plan) do
			kept[s.id] = tab.items[s.id]
			local item = itemOf(s, stats)
			if item then tab.items[s.id] = item else ok = false end
		end
		if ok then
			ok, env = pcall(function()
				local e = calcs.initEnv(build, "CALCULATOR")
				e.triggerSourceCache = {}
				calcs.perform(e)
				return e
			end)
		end
		for id, item in pairs(kept) do tab.items[id] = item end
		return ok and env.player.output or nil
	end
	local function legal(out)
		for _, a in ipairs(W.ATTRS) do if num(out["Req" .. a[1]]) > num(out[a[1]]) then return false end end
		for e, had in pairs(first.resists) do if e ~= "chaos" and num(out[e:gsub("^%l", string.upper) .. "Resist"]) < math.min(75, had) then return false end end
		return num(out.SpiritUnreserved) >= 0
	end
	local function fits(stats, mod, place)
		local n = 1
		for i, m in ipairs(stats) do
			if i ~= place then
				if m.group == mod.group then return false end
				if m.type == mod.type then n = n + 1 end
			end
		end
		return n <= 3
	end
	local function with(plan, s, place, mod)
		local new, stats = {}, {}
		for k, v in pairs(plan) do new[k] = v end
		for i, m in ipairs(new[s] or s.stats) do stats[i] = m end
		stats[place] = mod
		new[s] = stats
		return new
	end
	local plan = {}
	local now = measure(plan)
	if not now or not legal(now) then return false end
	local cur = Upgrade.measure(now)
	cur.score = W.score(goal, first.measure, cur)
	for _ = 1, 6 do
		local pick
		local function try(new)
			local out = measure(new)
			if not out or not legal(out) then return end
			local m = Upgrade.measure(out)
			if m.hit < math.min(cur.hit, first.measure.hit) * 0.9999 or m.ehp < math.min(cur.ehp, first.measure.ehp) * 0.9999 then return end
			m.score = W.score(goal, first.measure, m)
			if m.score > (pick or cur).score + 0.01 then pick = m; pick.plan = new end
		end
		for _, s in ipairs(slots) do
			for i, m in ipairs(plan[s] or s.stats) do
				if W.ATTR_HASH[m.hash] then
					-- First the best other modifier for this place, then the cheapest place for the attribute
					local fill, best
					for _, mod in ipairs(s.list) do
						if not W.ATTR_HASH[mod.hash] and fits(plan[s] or s.stats, mod, i) then
							local new = with(plan, s, i, mod)
							local out = measure(new)
							local score = out and W.score(goal, first.measure, Upgrade.measure(out))
							if score and (not best or score > best) then fill, best = new, score end
						end
					end
					if fill then
						try(fill)
						for _, s2 in ipairs(slots) do
							for _, attr in ipairs(s2 ~= s and s2.list or {}) do
								for j, old in ipairs(W.ATTR_HASH[attr.hash] and (fill[s2] or s2.stats) or {}) do
									-- Boots keep their movement speed
									if old.hash ~= "2250533757" and fits(fill[s2] or s2.stats, attr, j) then try(with(fill, s2, j, attr)) end
								end
							end
						end
					end
				end
			end
		end
		if not pick then break end
		plan, cur = pick.plan, pick
	end
	local moved = false
	for _, s in ipairs(slots) do
		if plan[s] then
			moved = true
			W.equip(s.target.slotName, rawOf(s, plan[s]))
			for i, m in ipairs(plan[s]) do s.target.stats[i] = { hash = m.hash, line = m.line } end
			W.targetNote(s.target)
		end
	end
	if moved then W.focus(W.mainGroup()); W.refit() end
	return moved
end

-- With the gear on, other supports can be the best ones, and those can ask for other passives and gear. Goes round up to
-- three times and ends on the best legal build seen, which is the one from the first gear step when nothing beats it.
function Upgrade.W.improve(goal, info, tree, gear)
	local W = Upgrade.W
	local first, best
	local function supportsNow()
		local list = {}
		for _, g in ipairs(W.ownGems(W.mainGroup())) do
			if g.support then list[#list + 1] = { gemId = tostring(g.data.id or g.gem.gemId), name = stripColorCodes(g.data.name) } end
		end
		return list
	end
	local function key()
		local names = {}
		for i, s in ipairs(supportsNow()) do names[i] = s.name end
		table.sort(names)
		return table.concat(names, "|")
	end
	local function take()
		local m = Upgrade.measure(W.focus(W.mainGroup()))
		local r = W.resistInfo()
		first = first or { measure = m, resists = r }
		local ok = #W.unmet() == 0
		for _, e in ipairs({ "fire", "cold", "lightning" }) do ok = ok and r[e] >= math.min(75, first.resists[e]) end
		if best and (not ok or m.hit < first.measure.hit * 0.9999 or m.ehp < first.measure.ehp * 0.9999) then best.last = false return end
		local score = W.score(goal, first.measure, m)
		if best and best.ok and score <= best.score + 0.01 then best.last = false return end
		best = { ok = ok, score = score, last = true, xml = build:SaveDB("code"), targets = copyTable(info.targets), notes = copyTable(info.notes),
			notables = info.notables and copyTable(info.notables), supports = supportsNow() }
	end
	take()
	local start, seen = key(), {}
	local grew = num((build.spec:CountAllocNodes())) > 0
	seen[start] = true
	for round = 1, start == "" and 1 or 3 do
		if start ~= "" then
			local grp = W.mainGroup()
			for i = #grp.gemList, 1, -1 do
				if grp.gemList[i].gemData and grp.gemList[i].gemData.grantedEffect.support then table.remove(grp.gemList, i) end
			end
			build.skillsTab:ProcessSocketGroup(grp)
			W.pickSupports(grp, 5, false)
			info.notes = W.makeLegal(true)
			take()
		end
		if round > 1 then
			-- The same supports lead to the same tree and gear again
			if seen[key()] then break end
			seen[key()] = true
			if grew then tree() end
			gear()
			take()
		end
		if W.moveAttributes(goal, info.targets, first) then take() end
	end
	if not best.last then
		loadBuildFromXML(best.xml, build.buildName)
		runRecalc()
	end
	info.targets, info.notes, info.notables, info.before = best.targets, best.notes, best.notables, first.measure
	local names = {}
	for i, s in ipairs(best.supports) do names[i] = s.name end
	table.sort(names)
	info.supportsNow = best.supports
	info.supportsChanged = table.concat(names, "|") ~= start
end

-- How long Mana and Life last without a flask, while hitting and with nothing to hit. 999 = they do not run out.
function Upgrade.W.lasts()
	local env = build.calcsTab.mainEnv
	local act = env and env.player and env.player.mainSkill
	if not act or not Upgrade.W.mainGem() then return nil end
	local f = Upgrade.facts(build.calcsTab.mainOutput, act)
	local more, supports = nil, {}
	for _, g in ipairs(Upgrade.W.ownGems(Upgrade.W.mainGroup())) do
		if g.support then
			supports[#supports + 1] = g.data.grantedEffect
			local _, lines = Upgrade.supportStats(g.data.grantedEffect)
			for _, l in ipairs(lines) do
				l = l:lower()
				if l:find("sacrifice") and (l:find("life") or l:find("mana")) then more = stripColorCodes(g.data.name) end
			end
		end
	end
	return { manaHit = f.manaHit, manaLull = f.manaLull, lifeHit = f.lifeHit, lifeLull = f.lifeLull, more = more, fight = Upgrade.fight(build.calcsTab.mainOutput, supports) }
end

-- Keeps only these passives, and the quest rewards once all acts are done. Attribute choices stay as they were.
function Upgrade.W.keepNodes(keep)
	local spec = build.spec
	for id, n in pairs(spec.allocNodes) do
		if not keep[id] and not isStartNode(n) and not (n.isQuestReward and Upgrade.W.questsDone()) then
			n.alloc = false
			n.allocMode = 0
			spec.allocNodes[id] = nil
		end
	end
	spec:BuildAllDependsAndPaths()
end

-- The order to take the final tree's passives: always the notable that gains most per point next. Weapon set and
-- ascendancy passives, and anything only a jewel connects, are left for the final stage.
function Upgrade.W.passiveOrder(goal)
	local spec = build.spec
	local state, jewels = spec:CreateUndoState(), copyTable(spec.jewels, true)
	local final, order = {}, {}
	for id, n in pairs(spec.allocNodes) do
		if not isStartNode(n) and num(n.allocMode) == 0 and (n.ascendancyName or "") == "" and n.isFreeAllocate == nil and not n.isQuestReward then final[id] = n end
	end
	local ok, err = pcall(function()
		Upgrade.W.keepNodes({})
		while true do
			-- Shortest ways from the tree so far to every passive that is still missing
			local from, queue, dist, head = {}, {}, {}, 1
			for id, n in pairs(spec.allocNodes) do
				if (n.ascendancyName or "") == "" then queue[#queue + 1] = n; dist[id] = 0 end
			end
			table.sort(queue, function(a, b) return a.id < b.id end)
			while queue[head] do
				local n = queue[head]
				head = head + 1
				for _, o in ipairs(n.linked) do
					if final[o.id] and not dist[o.id] then
						dist[o.id], from[o.id] = dist[n.id] + 1, n
						queue[#queue + 1] = o
					end
				end
			end
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			local base, pick = Upgrade.measure(baseOut or build.calcsTab.mainOutput), nil
			for id, d in pairs(dist) do
				if d > 0 then
					local n = spec.nodes[id]
					local add, at = {}, n
					while dist[at.id] > 0 do add[at] = true; at = from[at.id] end
					local good = n.type ~= "Normal"
					local okRun, out = pcall(calcFunc, { addNodes = add })
					local gain = (okRun and out and Upgrade.W.score(goal, base, Upgrade.measure(out)) or 0) / d
					-- Notables first; the small passives that are left come last
					if not pick or (good and not pick.good) or (good == pick.good and (gain > pick.gain or (gain == pick.gain and id < pick.id))) then
						pick = { id = id, gain = gain, good = good }
					end
				end
			end
			if not pick then break end
			local path, at = {}, spec.nodes[pick.id]
			while dist[at.id] > 0 do table.insert(path, 1, at); at = from[at.id] end
			for _, n in ipairs(path) do
				n.alloc, n.allocMode = true, 0
				spec.allocNodes[n.id] = n
				order[#order + 1] = n.id
			end
			spec:BuildAllDependsAndPaths()
			build.calcsTab:BuildOutput()
		end
	end)
	spec:RestoreUndoState(state)
	spec.jewels = jewels
	spec:BuildAllDependsAndPaths()
	Upgrade.W.calc()
	if not ok then error(err, 0) end
	return order
end

function Upgrade.W.activeLoadoutName()
	for _, raw in ipairs(getLoadoutNames()) do
		local ok, lo = pcall(function() return build:GetLoadoutByName(raw) end)
		if ok and lo and lo.specId == build.treeTab.activeSpec and lo.skillSetId == build.skillsTab.activeSkillSetId
			and lo.itemSetId == build.itemsTab.activeItemSetId and lo.configSetId == build.configTab.activeConfigSetId then
			return raw
		end
	end
	error("Give this stage its own tree, skills, gear and settings first, then make leveling stages.", 0)
end

-- Stages PathTune made, lowest level first. The last one is the final build.
function Upgrade.W.markedStages()
	local list = {}
	for _, raw in ipairs(getLoadoutNames()) do
		local ok, lo = pcall(function() return build:GetLoadoutByName(raw) end)
		local set = ok and lo and lo.configSetId and lo.specId and lo.skillSetId and lo.itemSetId and build.configTab.configSets[lo.configSetId]
		local level = set and num(set.input[Upgrade.W.MARK]) or 0
		if level > 0 then list[#list + 1] = { raw = raw, level = level, lo = lo, final = set.input[Upgrade.W.ORDER] ~= nil, order = set.input[Upgrade.W.ORDER] } end
	end
	table.sort(list, function(a, b)
		if a.level ~= b.level then return a.level < b.level end
		return not a.final and b.final
	end)
	return list
end

function Upgrade.W.makeStages(params)
	local goal = tostring(params.goal or "balanced")
	local finalLevel = math.floor(num(build.characterLevel))
	if not Upgrade.W.mainGem() then error("Choose a main skill first.", 0) end
	local levels, seen = {}, {}
	for _, l in ipairs(type(params.levels) == "table" and params.levels or { 5, 15, 30, 45, 60 }) do
		l = math.floor(num(l))
		if l >= 2 and l < finalLevel and not seen[l] then seen[l] = true; levels[#levels + 1] = l end
	end
	table.sort(levels)
	if #levels == 0 then error("Leveling stages must be below the build's level, " .. finalLevel .. ".", 0) end
	if #levels > 8 then error("Choose at most 8 stages.", 0) end
	local source = Upgrade.W.activeLoadoutName()
	if source == "Default" then
		build:RenameLoadout(source, "Final")
		build:SyncLoadouts(true)
		source = Upgrade.W.activeLoadoutName()
	end
	for _, st in ipairs(Upgrade.W.markedStages()) do
		if st.raw == source and not st.final then error("This is a leveling stage. Switch to the final stage first.", 0) end
	end
	for _, st in ipairs(Upgrade.W.markedStages()) do
		if st.raw ~= source and not st.final then build:DeleteLoadout(st.raw, source) end
	end
	local taken = {}
	for _, raw in ipairs(getLoadoutNames()) do taken[stripColorCodes(raw)] = true end
	for _, l in ipairs(levels) do
		if taken["Level " .. l] then error("You already have a stage called \"Level " .. l .. "\". Rename it first.", 0) end
	end

	local order = Upgrade.W.passiveOrder(goal)
	local finalMain, autoLevel = build.mainSocketGroup, build.characterLevelAutoMode
	build.configTab.input[Upgrade.W.MAIN] = finalMain
	build.configTab.input[Upgrade.W.MARK] = finalLevel
	build.configTab.input[Upgrade.W.ORDER] = table.concat(order, ",")
	local mainData = Upgrade.W.mainGem().data
	local kind = Upgrade.W.kindOf(mainData)
	local wields = Upgrade.W.weaponTypes(mainData)
	local maxLevels, stages = {}, {}
	for _, grp in ipairs(build.skillsTab.socketGroupList) do
		for _, g in ipairs(Upgrade.W.ownGems(grp)) do
			if not g.support then maxLevels[g.data.name] = math.max(num(maxLevels[g.data.name]), num(g.gem.level)) end
		end
	end
	for _, level in ipairs(levels) do
		build:SetActiveLoadout(build:GetLoadoutByName(source))
		build:CopyLoadout(source, "Level " .. level)
		build.mainSocketGroup = finalMain
		local input = build.configTab.input
		input[Upgrade.W.MARK], input[Upgrade.W.ORDER] = level, nil
		Upgrade.W.setLevel(level)
		local keep = {}
		for i = 1, math.min(#order, Upgrade.W.pointsAt(level)) do keep[order[i]] = true end
		Upgrade.W.keepNodes(keep)
		for slotName, ctrl in pairs(build.itemsTab.slots) do
			local item = not ctrl.nodeId and num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
			if item and num(item.requirements.level) > level then Upgrade.W.unequip(slotName) end
		end
		local worn = Upgrade.W.calc() or build.calcsTab.mainOutput
		for _, slotName in ipairs(Upgrade.W.GEAR) do
			local ctrl = build.itemsTab.slots[slotName]
			local item = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
			if item and Upgrade.W.tooHeavy(item, worn) then Upgrade.W.unequip(slotName) end
		end
		Upgrade.W.calc()
		-- Skills that cannot be cut yet wait for a later stage
		local tab, main = build.skillsTab, Upgrade.W.mainGroup()
		-- shortcut: skills start with 2 support sockets and Jeweller's Orbs add more. PoB 2 has no drop levels for the orbs,
		-- so stages stay at 2, then 3. Use real levels if the data ever has them.
		local sockets = level < Upgrade.W.SUPPORT_LEVEL[3] and 2 or 3
		for i = #tab.socketGroupList, 1, -1 do
			local grp = tab.socketGroupList[i]
			local usable, own = true, Upgrade.W.ownGems(grp)
			for n = #own, 1, -1 do
				local g = own[n]
				if g.support then
					if (Upgrade.W.SUPPORT_LEVEL[num(g.data.Tier)] or finalLevel) > level then table.remove(grp.gemList, g.index) end
				elseif not Upgrade.W.gemLevel(g.data) or (grp == main and not select(2, Upgrade.W.gemLevel(g.data))) then
					usable = false
				end
			end
			own = Upgrade.W.ownGems(grp)
			local count = 0
			for _, g in ipairs(own) do if g.support then count = count + 1 end end
			for n = #own, 1, -1 do
				if own[n].support and count > sockets then table.remove(grp.gemList, own[n].index); count = count - 1 end
			end
			if grp == main then
				main = usable and grp or nil
				if not usable then table.remove(tab.socketGroupList, i) end
			elseif #own > 0 and not usable then
				table.remove(tab.socketGroupList, i)
			else
				tab:ProcessSocketGroup(grp)
			end
		end
		local instead
		if main then
			Upgrade.W.focus(main)
		else
			local list = Upgrade.W.rankSkills(kind, true)
			if not list[1] then list = Upgrade.W.rankSkills(nil, true) end
			if not list[1] then error("PathTune found no skill for level " .. level .. ".", 0) end
			-- A skill for the same weapon as the final build is the better way there
			for i, x in ipairs(list) do
				local same = false
				for _, t in ipairs(Upgrade.W.weaponTypes(data.gems[x.gemId])) do same = same or isValueInArray(wields, t) ~= nil end
				if same and x.fits and not x.setup then table.insert(list, 1, table.remove(list, i)) break end
			end
			instead = list[1].name
			local others = {}
			for _, grp in ipairs(tab.socketGroupList) do if not grp.source then others[#others + 1] = grp end end
			main = Upgrade.W.setSkill(data.gems[list[1].gemId])
			for _, grp in ipairs(others) do table.insert(tab.socketGroupList, grp) end
			Upgrade.W.focus(main)
		end
		-- A weapon the skill cannot use is no weapon
		local gd = Upgrade.W.mainGem().data
		local ctrl = build.itemsTab.slots["Weapon 1"]
		local held = num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
		if held and dpsOf(build.calcsTab.mainOutput) <= 0 then Upgrade.W.unequip("Weapon 1"); held = nil end
		if not held then
			Upgrade.W.focus(main)
			local w = Upgrade.W.bestWeapon(gd)
			if w then
				-- The plain weapon only chooses the type: gearTargets puts an example weapon in its place
				Upgrade.W.equip("Weapon 1", w.raw)
				Upgrade.W.focus(main)
				Upgrade.W.refit(maxLevels)
			end
		end
		Upgrade.W.gearTargets(goal, true)
		Upgrade.W.focus(main)
		Upgrade.W.makeLegal(false, maxLevels)
		Upgrade.W.pickSupports(main, sockets, true)
		Upgrade.W.makeLegal(false, maxLevels)
		local out = Upgrade.W.focus(main)
		build.configTab.input[Upgrade.W.MAIN] = build.mainSocketGroup
		stages[#stages + 1] = {
			name = "Level " .. level, level = level, dps = dpsOf(out), ehp = num(out.TotalEHP), points = (build.spec:CountAllocNodes()),
			skill = stripColorCodes(Upgrade.W.mainGem().data.name), instead = instead, unmet = Upgrade.W.unmet(),
		}
	end
	build:SetActiveLoadout(build:GetLoadoutByName(source))
	build.characterLevel, build.characterLevelAutoMode = finalLevel, autoLevel
	build.mainSocketGroup, build.calcsTab.input.skill_number = finalMain, finalMain
	return stages
end

-- The order to take the final stage's passives in: for every passive that is still in the tree its point and level
function Upgrade.W.orderOf(last)
	local spec = build.treeTab.specList[last.lo.specId]
	local list, l = {}, 1
	for id in tostring(last.order):gmatch("%d+") do
		local n = spec and spec.allocNodes[tonumber(id)]
		if n then
			while Upgrade.W.pointsAt(l) < #list + 1 and l < last.level do l = l + 1 end
			list[#list + 1] = { node = n, level = l }
		end
	end
	return list
end

-- The same order for the screen, stage by stage. Small passives count toward the notable they lead to.
passiveOrderByStage = function()
	local stages = Upgrade.W.markedStages()
	local last = stages[#stages]
	if #stages < 2 or not last.final then return nil end
	local out, at, small = {}, 0, 0
	local order = Upgrade.W.orderOf(last)
	for _, st in ipairs(stages) do
		local row = { stage = stripColorCodes(st.raw), level = st.level, steps = {} }
		local upTo = st == last and #order or math.min(#order, Upgrade.W.pointsAt(st.level))
		while at < upTo do
			at = at + 1
			local n = order[at].node
			small = small + 1
			if n.type ~= "Normal" then
				row.steps[#row.steps + 1] = { nodeId = n.id, name = stripColorCodes(n.dn or n.name or n.type), type = n.type, points = small, point = at, level = order[at].level }
				small = 0
			end
		end
		-- What is left at the end of a stage leads to a notable of the next one, or is only small passives
		if small > 0 then
			row.steps[#row.steps + 1] = { nodeId = order[at].node.id, name = "Small passives", type = "Normal", points = small, point = at, level = order[at].level }
			small = 0
		end
		out[#out + 1] = row
	end
	return out
end

-- One planner file for all stages: every passive, skill and slot carries the levels it is for.
function Upgrade.W.plannerTable()
	local stages = Upgrade.W.markedStages()
	local last = stages[#stages]
	if #stages < 2 or not last.final then return nil end
	local function tableOf(st)
		local t = BuildExportPoE2.BuildTable(build, {}, { specIndex = st.lo.specId, skillSetId = st.lo.skillSetId, itemSetId = st.lo.itemSetId })
		-- Skills that come with an item need no gem
		local own = {}
		for _, grp in ipairs(build.skillsTab.skillSets[st.lo.skillSetId].socketGroupList) do
			for _, g in ipairs(Upgrade.W.ownGems(grp)) do own[tostring(g.data.gameId)] = true end
		end
		for i = #(t.skills or {}), 1, -1 do if not own[t.skills[i].id] then table.remove(t.skills, i) end end
		return t
	end
	local root = tableOf(last)
	root.description = string.format("Made with PathTune for level 1 to %d. Skills and gear change with your level. Passives show the level to take them.", last.level)

	local spec = build.treeTab.specList[last.lo.specId]
	local level = {}
	for point, p in ipairs(Upgrade.W.orderOf(last)) do
		if p.node.stringId then level[p.node.stringId] = { l = p.level, point = point } end
	end
	local free, asc, quest = {}, {}, {}
	for _, n in pairs(spec.allocNodes) do
		if n.stringId and n.isQuestReward then quest[n.stringId] = true end
		if n.stringId and isStartNode(n) then free[n.stringId] = true
		elseif n.stringId and (n.ascendancyName or "") ~= "" then asc[n.stringId] = true end
	end
	for _, p in ipairs(root.passives) do
		local at = level[p.id]
		p.level_interval = { at and at.l or (asc[p.id] or free[p.id]) and 1 or last.level, 100 }
		local text = at and string.format("Point %d: take at level %d", at.point, at.l) or asc[p.id] and "Take after a Trial of Ascendancy" or quest[p.id] and "Quest reward: costs no point" or not free[p.id] and "Take last" or nil
		p.additional_text = (p.additional_text and text) and p.additional_text .. "\n" .. text or p.additional_text or text
	end
	table.sort(root.passives, function(a, b)
		local x, y = level[a.id] and level[a.id].point or 9999, level[b.id] and level[b.id].point or 9999
		if x ~= y then return x < y end
		return a.id < b.id
	end)

	root.skills, root.inventory_slots = {}, {}
	local from, open = 1, {}
	for i, st in ipairs(stages) do
		local to = i == #stages and 100 or stages[i + 1].level - 1
		if i == 1 then from = 1 else from = st.level end
		local t = i == #stages and tableOf(last) or tableOf(st)
		local now = {}
		for _, key in ipairs({ "skills", "inventory_slots" }) do
			for _, entry in ipairs(t[key] or {}) do
				local same = key .. dkjson.encode(entry, { keyorder = { "id", "inventory_id", "slot_x", "additional_text", "support_skills" } })
				local kept = open[same]
				if kept then
					kept.level_interval[2] = to
					for _, s in ipairs(kept.support_skills or {}) do s.level_interval[2] = to end
				else
					kept = entry
					kept.level_interval = { from, to }
					if key == "inventory_slots" then kept.slot_y = num(kept.slot_y) end
					for n, s in ipairs(kept.support_skills or {}) do
						if type(s) == "string" then s = { id = s } end
						s.level_interval = { from, to }
						s.additional_text = string.format("No. %d%s", n, ({ [3] = ": needs a Lesser Jeweller's Orb", [4] = ": needs a Greater Jeweller's Orb", [5] = ": needs a Perfect Jeweller's Orb" })[n] or "")
						kept.support_skills[n] = s
					end
					table.insert(root[key], kept)
				end
				now[same] = kept
			end
		end
		open = now
	end
	return root
end

function Upgrade.W.resistInfo()
	local out, r = build.calcsTab.mainOutput or {}, {}
	for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do r[e:lower()] = num(out[e .. "Resist"]) end
	return r
end

-- The gear step also changes supports and passives. Doing the tree or gear step again must not build on those changes, or the
-- result depends on how often a step was done. So both steps remember what they started from, as long as nobody changed their result.
Upgrade.W.before = {}
function Upgrade.W.mark()
	local g, grp = Upgrade.W.mainGem()
	if not g then return nil end
	local ids, sups = {}, {}
	for id in pairs(build.spec.allocNodes) do ids[#ids + 1] = id end
	table.sort(ids)
	for _, x in ipairs(Upgrade.W.ownGems(grp)) do if x.support then sups[#sups + 1] = tostring(x.gem.gemId) end end
	return table.concat({ num(build.characterLevel), tostring(g.gem.gemId), table.concat(sups, "|"), table.concat(ids, ",") }, ";")
end

function Upgrade.W.remember()
	local _, grp = Upgrade.W.mainGem()
	if not grp then return nil end
	local r = { level = Upgrade.W.mainGem().gem.level, supports = {}, tree = build.spec:CreateUndoState() }
	for _, x in ipairs(Upgrade.W.ownGems(grp)) do if x.support then r.supports[#r.supports + 1] = x.data end end
	return r
end

function Upgrade.W.goBack(step)
	local r = Upgrade.W.before[step]
	if not r or not r.after or r.after ~= Upgrade.W.mark() then return end
	local g, grp = Upgrade.W.mainGem()
	g.gem.level = r.level
	for i = #grp.gemList, 1, -1 do
		if grp.gemList[i].gemData and grp.gemList[i].gemData.grantedEffect.support then table.remove(grp.gemList, i) end
	end
	for _, gd in ipairs(r.supports) do grp.gemList[#grp.gemList + 1] = newGemInstance(gd, 1, 0) end
	build.skillsTab:ProcessSocketGroup(grp)
	-- Jewels stay as they are now. PoB writes into the table it restores from, so it gets a copy
	local spec, jewels = build.spec, copyTable(build.spec.jewels, true)
	local tree = copyTable(r.tree, true)
	tree.hashOverrides = copyTable(r.tree.hashOverrides, true)
	spec:RestoreUndoState(tree)
	spec.jewels = jewels
	spec:BuildAllDependsAndPaths()
	Upgrade.W.focus(grp)
end

-- The steps of the guided build. Each one starts from what the earlier steps left, so a step can be done again.
function Upgrade.W.run(op, params)
	local W, info = Upgrade.W, {}
	local spec = build.spec
	local goal = tostring(params.goal or "balanced")
	if goal ~= "survive" and goal ~= "damage" and goal ~= "balanced" then error("Unknown goal: " .. goal, 0) end
	local function clearGear()
		for slot, ctrl in pairs(build.itemsTab.slots) do
			if not ctrl.nodeId and num(ctrl.selItemId) > 0 then W.unequip(slot) end
		end
	end
	local function clearTree()
		spec:ResetNodes()
		spec:BuildAllDependsAndPaths()
		W.questRewards()
	end
	local function weapon()
		local g, grp = W.mainGem()
		if not g then return end
		W.focus(grp)
		local w = W.bestWeapon(g.data)
		if w then W.equip("Weapon 1", w.raw) end
		W.focus(grp)
	end
	local function tree()
		clearGear()
		clearTree()
		weapon()
		info.notes = W.makeLegal(true)
		info.notables = W.growTree(goal)
		for _, n in ipairs(W.makeLegal(true)) do table.insert(info.notes, n) end
		weapon()
	end
	local function gear()
		clearGear()
		weapon()
		info.targets = W.gearTargets(goal, false)
		info.notes = W.makeLegal(true)
	end
	-- Stages were made from the build as it was before this step
	if op == "skill" or op == "supports" or op == "tree" or op == "gear" then
		for _, st in ipairs(W.markedStages()) do
			if st.lo.specId == build.treeTab.activeSpec and not st.final then error("This is a leveling stage. Switch to the final stage first.", 0) end
		end
		local source = W.activeLoadoutName()
		for _, st in ipairs(W.markedStages()) do
			if not st.final then build:DeleteLoadout(st.raw, source) end
		end
		build.configTab.input[W.MARK], build.configTab.input[W.ORDER], build.configTab.input[W.MAIN] = nil, nil, nil
		spec = build.spec
	end
	if op == "start" then
		local cls = spec.tree.classes[num(params.classId)]
		spec:SelectClass(num(params.classId))
		if num(params.ascendClassId) > 0 and cls.classes[num(params.ascendClassId)] then spec:SelectAscendClass(num(params.ascendClassId)) end
		W.setLevel(math.max(1, math.min(100, math.floor(tonumber(params.level) or 65))))
		W.questRewards()
	elseif op == "skill" then
		local gd = data.gems[tostring(params.gemId)]
		if not gd or gd.grantedEffect.support then error("Skill gem not found.", 0) end
		clearGear()
		clearTree()
		W.calc()
		if not W.gemLevel(gd) then error(stripColorCodes(gd.name) .. " cannot be used at level " .. num(build.characterLevel) .. " yet.", 0) end
		W.setSkill(gd)
		weapon()
	elseif op == "supports" then
		local g, grp = W.mainGem()
		if not g then error("Choose a main skill first.", 0) end
		for i = #grp.gemList, 1, -1 do
			if grp.gemList[i].gemData and grp.gemList[i].gemData.grantedEffect.support then table.remove(grp.gemList, i) end
		end
		build.skillsTab:ProcessSocketGroup(grp)
		info.supports, info.checked = W.pickSupports(grp, 5, false)
	elseif op == "tree" then
		W.goBack("gear")
		W.goBack("tree")
		W.before.tree = W.remember()
		tree()
		if W.before.tree then W.before.tree.after = W.mark() end
	elseif op == "gear" then
		W.goBack("gear")
		W.before.gear = W.remember()
		gear()
		if W.mainGem() then W.improve(goal, info, tree, gear) end
		if W.before.gear then W.before.gear.after = W.mark() end
	elseif op == "finish" then
		info.notes = W.makeLegal(true)
	elseif op == "stages" then
		info.stages = W.makeStages(params)
	elseif op == "adopt" then
		-- The build a helper engine found, under the name it has now
		if type(params.xml) ~= "string" or params.xml == "" then error("There is no build to use.", 0) end
		info.before = Upgrade.measure(build.calcsTab.mainOutput)
		loadBuildFromXML(params.xml, build.buildName)
		runRecalc()
		info.targets, info.notables, info.supportsNow, info.supportsChanged = params.targets, params.notables, params.supports, true
		if W.before.gear then W.before.gear.after = W.mark() end
	else
		error("Unknown step: " .. tostring(op), 0)
	end
	local g, grp = W.mainGem()
	if grp then W.focus(grp) else W.calc() end
	build.treeTab.modFlag, build.skillsTab.modFlag, build.itemsTab.modFlag, build.configTab.modFlag = true, true, true, true
	local out = build.calcsTab.mainOutput
	local used, asc = build.spec:CountAllocNodes()
	info.unmet, info.measure, info.resists = W.unmet(), Upgrade.measure(out), W.resistInfo()
	info.chaosImmune = out.ChaosInoculation == true
	local mg = W.mainGem()
	info.part = mg and W.partOf(mg.gem) or nil
	local rate = num(hitter(out).HitSpeed)
	if rate > 0 and math.abs(rate - num(hitter(out).Speed)) > 0.01 then info.hitRate = rate end
	info.pointsUsed, info.pointsLeft, info.ascUsed = used, Upgrade.unspentPoints(), asc
	info.lasts, info.questRewards = W.lasts(), 0
	for _, n in pairs(build.spec.allocNodes) do if n.isQuestReward then info.questRewards = info.questRewards + 1 end end
	info.skill = g and { name = stripColorCodes(g.data.name), level = num(g.gem.level), maxLevel = (W.gemLevel(g.data)) } or nil
	return info
end

survivalSummary = Upgrade.survival

do
	local dir = arg[0]:match("^(.*[/\\])") or ""
	local planner = { dir = dir, dkjson = dkjson, num = num, findActiveSkillForGroup = findActiveSkillForGroup, newGemInstance = newGemInstance, dpsOf = dpsOf, hitter = hitter, resistMax = resistMax, stripColorCodes = stripColorCodes, configOptions = ConfigOptions, checkOffhandOccupiedBy2H = checkOffhandOccupiedBy2H }
	dofile(dir .. "support_planner.lua")(Upgrade, planner)
	dofile(dir .. "helper_model.lua")(Upgrade, planner)
	dofile(dir .. "build_advice.lua")(Upgrade, { num = num, stripColorCodes = stripColorCodes, dpsOf = dpsOf })
	dofile(dir .. "long_fight.lua")(Upgrade, { num = num, stripColorCodes = stripColorCodes, dpsOf = dpsOf, interpolateModRanges = interpolateModRanges })
end

-- Command dispatcher
dispatch = function(cmd, params)
	params = params or {}
	if cmd == "ping" then
		return {
			version = "2.4.0",
			pobVersion = tostring(launch.versionNumber or "1.0"),
			pobCommit = "cce19dd",
			bootMs = boot_ms,
		}
	elseif cmd == "get_tree_static" then
		return extractTreeStatic()
	elseif cmd == "new_blank_build" then
		lastImportedLeague = ""
		local cid = math.floor(tonumber(params.classId) or 0)
		local bname = tostring(params.name or "Current Build")
		if GlobalCache and GlobalCache.cachedData and wipeGlobalCache then
			wipeGlobalCache()
		end
		if __mainObject__ and __mainObject__.main and __mainObject__.main.popups then
			__mainObject__.main.popups = {}
		end
		__mainObject__.main:SetMode("BUILD", false, bname)
		runCallback("OnFrame")
		if build.spec and build.spec.SelectClass and build.spec.tree.classes[cid] and cid ~= num(build.spec.curClassId) then
			pcall(function() build.spec:SelectClass(cid) end)
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "wizard" then
		local op = tostring(params.op or "")
		if op == "skills" then
			local kind = tostring(params.kind or "")
			return { skills = Upgrade.W.rankSkills(kind ~= "" and kind or nil, false), level = num(build.characterLevel) }
		end
		if op == "start" and not build.spec.tree.classes[num(params.classId)] then error("Choose a class first.", 0) end
		if op == "start" then dispatch("new_blank_build", { classId = params.classId, name = params.name }) end
		local before = build:SaveDB("code")
		local buildName = build.buildName
		local ok, info = pcall(Upgrade.W.run, op, params)
		if not ok then
			-- Half a step is not a step: put the build back
			loadBuildFromXML(before, buildName)
			runRecalc()
			error(info, 0)
		end
		runRecalc()
		local snap = extractSnapshot()
		snap.wizard = info
		return snap
	elseif cmd == "long_fight" then
		return Upgrade.longFight(params)
	elseif cmd == "set_character" then
		if params.name ~= nil and tostring(params.name) ~= "" then
			build.buildName = tostring(params.name)
		end
		if params.level ~= nil then
			local lvl = math.max(1, math.min(100, math.floor(tonumber(params.level) or 1)))
			build.characterLevel = lvl
			build.characterLevelAutoMode = false
			if build.configTab.input[Upgrade.W.MARK] then build.configTab.input[Upgrade.W.MARK] = lvl end
		end
		if params.classId ~= nil then
			local cid = math.floor(tonumber(params.classId) or 0)
			if cid ~= build.spec.curClassId then
				build.spec:SelectClass(cid)
				build.spec:AddUndoState()
			end
		end
		if params.ascendClassId ~= nil then
			local aid = math.floor(tonumber(params.ascendClassId) or 0)
			if aid ~= build.spec.curAscendClassId then
				build.spec:SelectAscendClass(aid)
				build.spec:AddUndoState()
			end
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "set_loadout" then
		if build.configTab.input[Upgrade.W.MARK] then build.configTab.input[Upgrade.W.MAIN] = build.mainSocketGroup end
		local rawNames = getLoadoutNames()
		if params.name and tostring(params.name) ~= "" then
			local target = tostring(params.name)
			local matchedName = nil
			for _, rawName in ipairs(rawNames) do
				if rawName == target or stripColorCodes(rawName) == target then
					matchedName = rawName
					break
				end
			end
			local lo = matchedName and build:GetLoadoutByName(matchedName) or build:GetLoadoutByName(target)
			if lo then build:SetActiveLoadout(lo) end
		else
			if params.specIndex ~= nil then
				local idx = math.floor(tonumber(params.specIndex) or 1)
				if build.treeTab.specList[idx] then
					build.treeTab:SetActiveSpec(idx, true)
				end
			end
			if params.skillSetId ~= nil then
				local sid = math.floor(tonumber(params.skillSetId) or 1)
				if build.skillsTab.skillSets[sid] then
					build.skillsTab:SetActiveSkillSet(sid, true)
				end
			end
			if params.itemSetId ~= nil then
				local iid = math.floor(tonumber(params.itemSetId) or 1)
				if build.itemsTab.itemSets[iid] then
					build.itemsTab:SetActiveItemSet(iid, true)
				end
			end
			if params.configSetId ~= nil then
				local cid = math.floor(tonumber(params.configSetId) or 1)
				if build.configTab.configSets[cid] then
					build.configTab:SetActiveConfigSet(cid, false, true)
				end
			end
			pcall(function() build:SyncLoadouts(true) end)
		end
		local stageLevel = num(build.configTab.input[Upgrade.W.MARK])
		if stageLevel > 0 then
			build.characterLevel = stageLevel
			build.characterLevelAutoMode = false
			local main = num(build.configTab.input[Upgrade.W.MAIN])
			if build.skillsTab.socketGroupList[main] then build.mainSocketGroup, build.calcsTab.input.skill_number = main, main end
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "manage_sets" then
		local rawNames = getLoadoutNames()
		local op = tostring(params.op or "")
		local name = stripColorCodes(tostring(params.name or ""))
		if op == "new_loadout" then
			if name == "" then error("Stage name cannot be empty.") end
			build:NewLoadout(name)
		elseif op == "copy_loadout" then
			local src = stripColorCodes(tostring(params.sourceName or ""))
			if src == "" then
				src = rawNames[1] or "Default"
			end
			if name == "" then name = src .. " Copy" end
			build:CopyLoadout(src, name)
		elseif op == "rename_loadout" then
			local oldName = stripColorCodes(tostring(params.oldName or ""))
			if oldName == "" or name == "" then error("Old and new stage names are required.") end
			build:RenameLoadout(oldName, name)
			pcall(function() build:SyncLoadouts(true) end)
		elseif op == "delete_loadout" then
			local target = stripColorCodes(tostring(params.name or ""))
			if #rawNames <= 1 then error("Cannot delete the last remaining stage.") end
			local nextName = ""
			for _, rawName in ipairs(rawNames) do
				if stripColorCodes(rawName) ~= target then
					nextName = rawName
					break
				end
			end
			if nextName == "" then error("No fallback stage available.") end
			build:DeleteLoadout(target, nextName)
			pcall(function() build:SyncLoadouts(true) end)
		else
			error("Unknown manage_sets op: " .. op)
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "load_xml" then
		local xml = params.xml
		if type(xml) ~= "string" or xml == "" then
			error("This file or code is not a valid Path of Building 2 build.")
		end
		if not (xml:find("<PathOfBuilding2") or xml:find("<PathOfBuilding")) or not xml:find("<Build") then
			error("This file or code is not a valid Path of Building 2 build.")
		end
		lastImportedLeague = ""
		loadBuildFromXML(xml, params.name or "Imported Build")
		runRecalc()
		autoSelectBestMainSkill()
		return extractSnapshot()
	elseif cmd == "load_json" or cmd == "merge_character_json" then
		local isMerge = (cmd == "merge_character_json")
		local rawJson = params.json
		if type(rawJson) ~= "string" or rawJson == "" then
			error("missing json parameter")
		end
		local parsed, _, errDecode = dkjson.decode(rawJson)
		if errDecode or type(parsed) ~= "table" then
			error("Invalid build/character JSON: " .. tostring(errDecode or "expected JSON object"))
		end

		local function sanitizeImportedItem(it, defaultInv)
			if type(it) ~= "table" then return end
			if it.ilvl == nil then it.ilvl = 0 end
			if it.name == nil then it.name = "" end
			if it.frameType == nil then it.frameType = 2 end
			if it.typeLine == nil then it.typeLine = tostring(it.baseType or "") end
			if it.baseType == nil then it.baseType = tostring(it.typeLine or "") end
			if defaultInv and (not it.inventoryId or it.inventoryId == "") then
				it.inventoryId = defaultInv
			end
		end

		local function normalizeCharacterJewels(cd)
			cd.jewels = type(cd.jewels) == "table" and cd.jewels or {}
			if #cd.jewels == 0 then
				local seen = {}
				local function collect(list)
					if type(list) ~= "table" then return end
					for _, it in ipairs(list) do
						if type(it) == "table" then
							local inv = tostring(it.inventoryId or "")
							local idKey = tostring(it.id or it.x or (#cd.jewels + 1)) .. ":" .. tostring(it.typeLine or it.baseType or "")
							if (inv == "PassiveJewels" or (type(cd.passives) == "table" and list == cd.passives.jewels)) and not seen[idKey] then
								seen[idKey] = true
								cd.jewels[#cd.jewels + 1] = it
							end
						end
					end
				end
				collect(cd.equipment)
				collect(cd.inventory)
				collect(cd.items)
				if type(cd.passives) == "table" then
					collect(cd.passives.jewels)
				end
			end
			for _, it in ipairs(cd.jewels) do
				sanitizeImportedItem(it, "PassiveJewels")
			end
			for _, it in ipairs(cd.equipment or {}) do
				sanitizeImportedItem(it, nil)
			end
		end

		local function syncSpecJewelsFromSlots(savedJewels)
			if not build or not build.spec or not build.itemsTab then return end
			build.spec.jewels = type(build.spec.jewels) == "table" and build.spec.jewels or {}
			if type(savedJewels) == "table" then
				for nid, iid in pairs(savedJewels) do
					if num(iid) > 0 and num(build.spec.jewels[nid]) == 0 and build.itemsTab.items[iid] then
						build.spec.jewels[nid] = iid
					end
				end
			end
			for _, slot in pairs(build.itemsTab.slots or {}) do
				if slot.nodeId then
					local sid = num(slot.selItemId)
					if sid > 0 and build.itemsTab.items[sid] then
						build.spec.jewels[slot.nodeId] = sid
					elseif num(build.spec.jewels[slot.nodeId]) > 0 and build.itemsTab.items[build.spec.jewels[slot.nodeId]] then
						slot.selItemId = build.spec.jewels[slot.nodeId]
					end
				end
			end
			pcall(function() build.itemsTab:UpdateSockets() end)
			pcall(function() build.spec:BuildClusterJewelGraphs() end)
			pcall(function() build.itemsTab:PopulateSlots() end)
		end

		-- Case A: PoE 2 in-game BuildPlanner `.build` JSON ({ name, ascendancy, passives = [...], skills = [...] })
		if not isMerge and type(parsed.passives) == "table" and parsed.character == nil and parsed.equipment == nil and (#parsed.passives > 0 or type(parsed.skills) == "table" or parsed.ascendancy ~= nil) then
			lastImportedLeague = ""
			__mainObject__.main:SetMode("BUILD", false, "")
			runCallback("OnFrame")
			local bname = tostring(params.name or parsed.name or "Imported .build")
			build.buildName = bname
			if BuildExportPoE2 and BuildExportPoE2.ImportTree then
				BuildExportPoE2.ImportTree(build.spec, parsed)
			end
			if BuildExportPoE2 and BuildExportPoE2.ImportSkills and type(parsed.skills) == "table" then
				local activeId = build.skillsTab.activeSkillSetId or 1
				local skillSet = build.skillsTab.skillSets[activeId] or build.skillsTab.skillSets[1]
				if skillSet then
					BuildExportPoE2.ImportSkills(build.skillsTab, skillSet, parsed)
					build.skillsTab:SetActiveSkillSet(skillSet.id)
				end
			end
			runRecalc()
			autoSelectBestMainSkill()
			return extractSnapshot()
		end

		-- Case B: Official GGG PoE 2 API character payload ({ character = { ... } } or unwrapped character object)
		local charData = parsed.character
		if type(charData) ~= "table" and type(parsed.passives) == "table" and type(parsed.equipment) == "table" then
			charData = parsed
		end
		if type(charData) ~= "table" then
			error("JSON is missing a 'character' object (expected GGG PoE 2 character response or PoE 2 .build file).")
		end

		charData.equipment = type(charData.equipment) == "table" and charData.equipment or {}
		charData.jewels = type(charData.jewels) == "table" and charData.jewels or {}
		charData.skills = type(charData.skills) == "table" and charData.skills or {}
		charData.inventory = type(charData.inventory) == "table" and charData.inventory or {}
		local p = type(charData.passives) == "table" and charData.passives or {}
		p.hashes = type(p.hashes) == "table" and p.hashes or {}
		p.jewel_data = type(p.jewel_data) == "table" and p.jewel_data or {}
		p.specialisations = type(p.specialisations) == "table" and p.specialisations or {}
		p.skill_overrides = type(p.skill_overrides) == "table" and p.skill_overrides or {}
		p.quest_stats = type(p.quest_stats) == "table" and p.quest_stats or {}
		p.mastery_effects = type(p.mastery_effects) == "table" and p.mastery_effects or {}
		charData.passives = p
		normalizeCharacterJewels(charData)

		if type(charData.league) == "string" and charData.league ~= "" then
			lastImportedLeague = charData.league
		end

		local syncTree = not isMerge or (params.syncTree == true)
		local syncItems = not isMerge or (params.syncItems == true)
		local syncJewels = not isMerge or (params.syncJewels == true)
		local syncSkills = not isMerge or (params.syncSkills == true)
		local fullOverwrite = (not isMerge) or (syncTree and syncItems and syncSkills)

		if fullOverwrite then
			local prevName = build.buildName
			__mainObject__.main:SetMode("BUILD", false, "")
			runCallback("OnFrame")

			-- Initialize latestTreeVersion BEFORE ImportPassiveTreeAndJewels so ImportFromNodeList doesn't reset spec.jewels to {}!
			if build.spec and latestTreeVersion and build.spec.treeVersion ~= latestTreeVersion then
				pcall(function() build.spec:Init(latestTreeVersion) end)
			end
			if build.spec and build.spec.BuildAllDependsAndPaths then
				pcall(function() build.spec:BuildAllDependsAndPaths() end)
			end

			if charData.class and build.latestTree and build.latestTree.internalAscendNameMap and build.latestTree.internalAscendNameMap[charData.class] then
				charData.class = build.latestTree.internalAscendNameMap[charData.class].ascendClass.name
			end

			build.importTab:ImportPassiveTreeAndJewels(charData)
			local savedJewels = {}
			for nid, iid in pairs(build.spec and build.spec.jewels or {}) do
				if num(iid) > 0 then savedJewels[nid] = iid end
			end
			for _, slot in pairs(build.itemsTab and build.itemsTab.slots or {}) do
				if slot.nodeId and num(slot.selItemId) > 0 then
					savedJewels[slot.nodeId] = slot.selItemId
				end
			end
			syncSpecJewelsFromSlots(savedJewels)
			build.calcsTab:BuildOutput()
			build.importTab:ImportItemsAndSkills(charData)
			syncSpecJewelsFromSlots(savedJewels)

			local chosenName = params.name
			if not chosenName or chosenName == "" or chosenName == "Imported Character" then
				if isMerge and prevName and prevName ~= "" and prevName ~= "Current Build" then
					chosenName = prevName
				else
					chosenName = charData.name and (tostring(charData.name) .. (charData.class and (" (" .. tostring(charData.class) .. ")") or "")) or "Imported Character"
				end
			end
			build.buildName = tostring(chosenName)
			build.itemsTab:PopulateSlots()
			build.configTab:BuildModList()
			runRecalc()
			autoSelectBestMainSkill()
			return extractSnapshot()
		end

		-- Selective merge preserving non-selected domains (e.g. planned Passive Tree & Stages)
		if charData.class and build.latestTree and build.latestTree.internalAscendNameMap and build.latestTree.internalAscendNameMap[charData.class] then
			charData.class = build.latestTree.internalAscendNameMap[charData.class].ascendClass.name
		end
		local ctrls = build.importTab and build.importTab.controls or {}
		local savedJewels = {}
		if syncTree then
			if build.spec and latestTreeVersion and build.spec.treeVersion ~= latestTreeVersion then
				pcall(function() build.spec:Init(latestTreeVersion) end)
			end
			local prevClrJ = ctrls.charImportTreeClearJewels and ctrls.charImportTreeClearJewels.state
			if ctrls.charImportTreeClearJewels then ctrls.charImportTreeClearJewels.state = syncJewels end
			build.importTab:ImportPassiveTreeAndJewels(charData)
			if ctrls.charImportTreeClearJewels and prevClrJ ~= nil then ctrls.charImportTreeClearJewels.state = prevClrJ end
			for nid, iid in pairs(build.spec and build.spec.jewels or {}) do
				if num(iid) > 0 then savedJewels[nid] = iid end
			end
			for _, slot in pairs(build.itemsTab and build.itemsTab.slots or {}) do
				if slot.nodeId and num(slot.selItemId) > 0 then
					savedJewels[slot.nodeId] = slot.selItemId
				end
			end
			syncSpecJewelsFromSlots(savedJewels)
		elseif syncJewels then
			build.spec.jewel_data = copyTable(charData.passives.jewel_data)
			for _, slot in pairs(build.itemsTab.slots or {}) do
				if slot.selItemId ~= 0 and slot.nodeId then
					build.itemsTab:DeleteItem(build.itemsTab.items[slot.selItemId])
				end
			end
			for _, itemData in ipairs(charData.jewels) do
				build.importTab:ImportItem(itemData)
			end
			syncSpecJewelsFromSlots(nil)
			build.itemsTab:AddUndoState()
		end

		if syncItems or syncSkills then
			local prevClrI = ctrls.charImportItemsClearItems and ctrls.charImportItemsClearItems.state
			local prevClrS = ctrls.charImportItemsClearSkills and ctrls.charImportItemsClearSkills.state
			if ctrls.charImportItemsClearItems then ctrls.charImportItemsClearItems.state = syncItems end
			if ctrls.charImportItemsClearSkills then ctrls.charImportItemsClearSkills.state = syncSkills end
			local workData = {}
			for k, v in pairs(charData) do workData[k] = v end
			workData.equipment = syncItems and charData.equipment or {}
			workData.skills = syncSkills and charData.skills or {}
			build.importTab:ImportItemsAndSkills(workData)
			if ctrls.charImportItemsClearItems and prevClrI ~= nil then ctrls.charImportItemsClearItems.state = prevClrI end
			if ctrls.charImportItemsClearSkills and prevClrS ~= nil then ctrls.charImportItemsClearSkills.state = prevClrS end
			if syncJewels or syncTree then
				syncSpecJewelsFromSlots(savedJewels)
			end
		end

		if charData.level and tonumber(charData.level) then
			build.characterLevel = tonumber(charData.level)
			build.characterLevelAutoMode = false
		end
		build.itemsTab:PopulateSlots()
		build.configTab:BuildModList()
		runRecalc()
		if syncSkills then
			autoSelectBestMainSkill()
		end
		return extractSnapshot()
	elseif cmd == "get_snapshot" then
		return extractSnapshot()
	elseif cmd == "preview_item" then
		local rawText = params.rawText
		if type(rawText) ~= "string" or rawText == "" then
			error("missing rawText parameter")
		end
		local item, normalizedRaw, wasWrapped, unrecognizedLines = parseOrWrapItemText(rawText, params.slotName)
		local summary = itemSummary(item)
		summary.raw = normalizedRaw
		summary.wrappedStats = wasWrapped
		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local slotName = params.slotName
		if not slotName or slotName == "" then
			slotName = summary.resolvedSlot ~= "" and summary.resolvedSlot or "Weapon 1"
			slotName = activeSlotKey(slotName, weaponSet)
		end
		if not build.itemsTab.slots[slotName] then
			error("Unknown target slot: " .. tostring(slotName))
		end
		local evalSlotName = slotName
		if slotName:find("^Weapon 1") then
			evalSlotName = activeSlotKey("Weapon 1", weaponSet)
		elseif slotName:find("^Weapon 2") then
			evalSlotName = activeSlotKey("Weapon 2", weaponSet)
		end
		local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
		local newOut = calcFunc({ repSlotName = evalSlotName, repItem = item })
		local equippedItem, reqWarnings = buildSlotComparisonMeta(item, slotName, baseOut, newOut)
		summary.resolvedSlot = slotName
		return {
			item = summary,
			modValues = Upgrade.modValues(item, evalSlotName, calcFunc, newOut),
			equippedModValues = Upgrade.modValues(build.itemsTab.items[build.itemsTab.slots[evalSlotName].selItemId], evalSlotName, calcFunc, baseOut),
			rawText = normalizedRaw,
			equippedItem = equippedItem,
			reqWarnings = reqWarnings,
			unrecognizedLines = unrecognizedLines or {},
			slotName = slotName,
			base = extractVitals(baseOut),
			preview = extractVitals(newOut),
			deltas = extractDeltas(newOut, baseOut),
		}
	elseif cmd == "equip_item" then
		local rawText = params.rawText
		if type(rawText) ~= "string" or rawText == "" then
			error("missing rawText parameter")
		end
		local item = parseOrWrapItemText(rawText, params.slotName)
		local summary = itemSummary(item)
		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local slotName = params.slotName
		if not slotName or slotName == "" then
			slotName = summary.resolvedSlot ~= "" and summary.resolvedSlot or "Weapon 1"
			slotName = activeSlotKey(slotName, weaponSet)
		end
		if not build.itemsTab.slots[slotName] then
			error("Unknown target slot: " .. tostring(slotName))
		end
		build.itemsTab:AddItem(item, true)
		build.itemsTab.slots[slotName]:SetSelItemId(item.id)
		build.itemsTab:PopulateSlots()
		build.itemsTab:AddUndoState()
		runRecalc()
		return extractSnapshot()
	elseif cmd == "item_bench_action" then
		local op = tostring(params.op or "")
		if op == "equip_existing" then
			local iid = math.floor(tonumber(params.itemId) or 0)
			local item = build.itemsTab.items[iid]
			if not item then error("Item not found on bench: " .. tostring(iid)) end
			local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
			local slotName = params.slotName
			if not slotName or slotName == "" then
				local okP, p = pcall(function() return item:GetPrimarySlot() end)
				slotName = (okP and p and p ~= "") and activeSlotKey(p, weaponSet) or "Weapon 1"
			end
			if not build.itemsTab.slots[slotName] then
				error("Unknown target slot: " .. tostring(slotName))
			end
			build.itemsTab.slots[slotName]:SetSelItemId(iid)
			build.itemsTab:PopulateSlots()
			build.itemsTab:AddUndoState()
		elseif op == "save_raw" then
			local rawText = tostring(params.rawText or "")
			if rawText == "" then error("missing rawText parameter") end
			local item = parseOrWrapItemText(rawText, params.slotName)
			build.itemsTab:AddItem(item, true)
			build.itemsTab:PopulateSlots()
			build.itemsTab:AddUndoState()
		elseif op == "delete_item" then
			local iid = math.floor(tonumber(params.itemId) or 0)
			local item = build.itemsTab.items[iid]
			if not item then error("Item not found on bench: " .. tostring(iid)) end
			build.itemsTab:DeleteItem(item)
			build.itemsTab:PopulateSlots()
			build.itemsTab:AddUndoState()
		elseif op == "toggle_slot_active" then
			local slotName = tostring(params.slotName or "")
			local active = (params.active == true)
			local slotCtrl = build.itemsTab.slots[slotName]
			if not slotCtrl then error("Unknown slot: " .. slotName) end
			slotCtrl.active = active
			if build.itemsTab.activeItemSet and build.itemsTab.activeItemSet[slotName] then
				build.itemsTab.activeItemSet[slotName].active = active
			end
			build.itemsTab:AddUndoState()
		elseif op == "socket_jewel" then
			local nodeId = math.floor(tonumber(params.nodeId) or 0)
			local slotName = "Jewel " .. tostring(nodeId)
			local slotCtrl = build.itemsTab.slots[slotName]
			if not slotCtrl then error("Unknown jewel socket: " .. slotName) end
			local itemId = tonumber(params.itemId) or 0
			if params.rawText and tostring(params.rawText) ~= "" then
				local j = parseOrWrapItemText(tostring(params.rawText), slotName)
				build.itemsTab:AddItem(j, true)
				itemId = j.id
			end
			slotCtrl:SetSelItemId(itemId)
			build.itemsTab:PopulateSlots()
			build.itemsTab:AddUndoState()
		else
			error("Unknown item_bench_action op: " .. op)
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "set_weapon_set" then
		local maxWs = getWeaponSetCount()
		local setNum = math.floor(tonumber(params.set) or 1)
		if setNum < 1 or setNum > maxWs then setNum = 1 end
		build.itemsTab.activeItemSet.weaponSet = setNum
		build.itemsTab:AddUndoState()
		runRecalc()
		return extractSnapshot()
	elseif cmd == "set_config" then
		local cfgSet = build.configTab.configSets and build.configTab.configSets[build.configTab.activeConfigSetId]
		if type(params.customModsList) == "table" then
			local cleanList = {}
			local joined = {}
			for idx, blk in ipairs(params.customModsList) do
				if type(blk) == "table" then
					local bTitle = tostring(blk.title or ("Block " .. idx))
					local bText = tostring(blk.text or "")
					local bEnabled = (blk.enabled ~= false)
					cleanList[#cleanList + 1] = { title = bTitle, text = bText, enabled = bEnabled }
					if bEnabled and bText ~= "" then
						joined[#joined + 1] = bText
					end
				end
			end
			if cfgSet then cfgSet.customModsList = cleanList end
			build.configTab.input.customMods = table.concat(joined, "\n")
		elseif params.customMods ~= nil then
			local txt = tostring(params.customMods)
			build.configTab.input.customMods = txt
			if cfgSet then
				cfgSet.customModsList = { { title = "Custom", text = txt, enabled = true } }
			end
		end
		if params.enemyIsBoss ~= nil then
			build.configTab.input.enemyIsBoss = tostring(params.enemyIsBoss)
		end
		if params.notes ~= nil and build.notesTab and build.notesTab.controls and build.notesTab.controls.edit then
			build.notesTab.controls.edit:SetText(tostring(params.notes))
		end
		if type(params.options) == "table" then
			for k, v in pairs(params.options) do
				build.configTab.input[tostring(k)] = v
			end
		end
		if type(params.unset) == "table" then
			for _, k in ipairs(params.unset) do
				build.configTab.input[tostring(k)] = nil
			end
		end
		if params.key ~= nil then
			build.configTab.input[tostring(params.key)] = params.value
		end
		build.configTab:BuildModList()
		runRecalc()
		return extractSnapshot()
	elseif cmd == "config_search_mods" then
		local query = tostring(params.query or ""):lower():gsub("^%s+", ""):gsub("%s+$", "")
		local terms = {}
		for t in query:gmatch("%S+") do terms[#terms + 1] = t end
		local results = {}
		local seen = {}
		for _, poolName in ipairs({ "Item", "Jewel", "Flask", "Charm", "Corruption", "Desecrated" }) do
			local pool = data.itemMods and data.itemMods[poolName]
			if type(pool) == "table" then
				for _, m in pairs(pool) do
					if type(m) == "table" and m[1] then
						local line = interpolateModRanges(m[1], 100)
						if line ~= "" and not seen[line] then
							local ll = line:lower()
							local okMatch = true
							for _, t in ipairs(terms) do
								if not ll:find(t, 1, true) then okMatch = false; break end
							end
							if okMatch then
								seen[line] = true
								results[#results + 1] = {
									line = line,
									raw = stripColorCodes(tostring(m[1])),
									source = poolName,
									affixType = m.type or "",
								}
								if #results >= 40 then break end
							end
						end
					end
				end
			end
			if #results >= 40 then break end
		end
		table.sort(results, function(a, b) return a.line < b.line end)
		return { query = query, mods = results }
	elseif cmd == "skill_action" then
		local op = params.op
		local groups = build.skillsTab.socketGroupList
		if op == "select_main" then
			local gi = tonumber(params.groupIndex) or 1
			if groups[gi] then
				build.mainSocketGroup = gi
				build.calcsTab.input.skill_number = gi
			end
		elseif op == "toggle_group" then
			local gi = tonumber(params.groupIndex) or 1
			local grp = groups[gi]
			if grp then grp.enabled = (params.enabled == true) end
		elseif op == "create_group" then
			local label = stripColorCodes(tostring(params.label or "New Skill Group"))
			local newGrp = {
				label = label,
				enabled = true,
				slot = params.slot or nil,
				includeInFullDPS = (params.includeInFullDPS == true),
				groupCount = math.max(1, math.floor(tonumber(params.groupCount) or 1)),
				gemList = {},
				mainActiveSkill = 1,
				mainActiveSkillCalcs = 1,
			}
			groups[#groups + 1] = newGrp
			build.skillsTab:ProcessSocketGroup(newGrp)
			build.skillsTab:AddUndoState()
		elseif op == "delete_group" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			if not groups[gi] then error("Invalid groupIndex") end
			table.remove(groups, gi)
			if gi < num(build.mainSocketGroup) then
				build.mainSocketGroup = math.max(1, num(build.mainSocketGroup) - 1)
			elseif num(build.mainSocketGroup) > #groups then
				build.mainSocketGroup = math.max(1, #groups)
			end
			build.calcsTab.input.skill_number = build.mainSocketGroup
			build.skillsTab:AddUndoState()
		elseif op == "reorder_group" then
			local fromIdx = math.floor(tonumber(params.fromIndex) or 0)
			local toIdx = math.floor(tonumber(params.toIndex) or 0)
			if fromIdx >= 1 and fromIdx <= #groups and toIdx >= 1 and toIdx <= #groups and fromIdx ~= toIdx then
				local grp = table.remove(groups, fromIdx)
				table.insert(groups, toIdx, grp)
				if build.mainSocketGroup == fromIdx then
					build.mainSocketGroup = toIdx
				elseif fromIdx < build.mainSocketGroup and toIdx >= build.mainSocketGroup then
					build.mainSocketGroup = build.mainSocketGroup - 1
				elseif fromIdx > build.mainSocketGroup and toIdx <= build.mainSocketGroup then
					build.mainSocketGroup = build.mainSocketGroup + 1
				end
				build.calcsTab.input.skill_number = build.mainSocketGroup
				build.skillsTab:AddUndoState()
			end
		elseif op == "rename_group" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			if groups[gi] then
				groups[gi].label = stripColorCodes(tostring(params.label or ""))
				build.skillsTab:AddUndoState()
			end
		elseif op == "set_group_slot" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			if groups[gi] then
				local sl = tostring(params.slot or "")
				groups[gi].slot = (sl ~= "" and sl) or nil
				build.skillsTab:ProcessSocketGroup(groups[gi])
				build.skillsTab:AddUndoState()
			end
		elseif op == "set_include_full_dps" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			if groups[gi] then
				groups[gi].includeInFullDPS = (params.includeInFullDPS == true)
				build.skillsTab:AddUndoState()
			end
		elseif op == "set_group_count" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			if groups[gi] then
				groups[gi].groupCount = math.max(1, math.min(50, math.floor(tonumber(params.groupCount) or 1)))
				build.skillsTab:AddUndoState()
			end
		elseif op == "set_group_weapon_set" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			local grp = groups[gi]
			if grp then
				local ws = math.floor(tonumber(params.weaponSet) or 0)
				if ws == 1 then
					grp.set1, grp.set2, grp.set3 = true, false, false
					grp.weaponSet = 1
				elseif ws == 2 then
					grp.set1, grp.set2, grp.set3 = false, true, false
					grp.weaponSet = 2
				elseif ws == 3 then
					grp.set1, grp.set2, grp.set3 = false, false, true
					grp.weaponSet = 3
				else
					grp.set1, grp.set2, grp.set3 = true, true, true
					grp.weaponSet = nil
				end
				build.skillsTab:AddUndoState()
			end
		elseif op == "toggle_gem" then
			local gi = tonumber(params.groupIndex) or 1
			local mi = tonumber(params.gemIndex) or 1
			local grp = groups[gi]
			if grp and grp.gemList[mi] then
				grp.gemList[mi].enabled = (params.enabled == true)
				build.skillsTab:ProcessSocketGroup(grp)
			end
		elseif op == "set_gem_stats" then
			local gi = tonumber(params.groupIndex) or 1
			local mi = tonumber(params.gemIndex) or 1
			local grp = groups[gi]
			if grp and grp.gemList[mi] then
				if params.level ~= nil then
					local gm = grp.gemList[mi]
					local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
					local maxL = (ge and ge.levels and #ge.levels) or 30
					gm.level = math.max(1, math.min(maxL, math.floor(tonumber(params.level) or 1)))
				end
				if params.quality ~= nil then
					grp.gemList[mi].quality = math.max(0, math.min(23, math.floor(tonumber(params.quality) or 0)))
				end
				if params.count ~= nil then
					grp.gemList[mi].count = math.max(1, math.min(50, math.floor(tonumber(params.count) or 1)))
				end
				build.skillsTab:ProcessSocketGroup(grp)
			end
		elseif op == "add_gem" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			local grp = groups[gi]
			if not grp then error("Invalid groupIndex") end
			local gd = findGemDataByNameOrId(params.gemName, params.gemId)
			if not gd then error("Gem not found: " .. tostring(params.gemName or params.gemId)) end
			local isSup = (gd.grantedEffect and gd.grantedEffect.support == true)
			local supCount = 0
			for _, gm in ipairs(grp.gemList or {}) do
				local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
				if ge and ge.support == true then supCount = supCount + 1 end
			end
			if isSup and supCount >= 5 then
				error("This skill group already has the maximum 5 support gems. Replace an existing support instead.")
			end
			if #grp.gemList >= 6 and not params.allowOverflow then
				error("This skill group already has 6 gems (maximum socket limit). Replace an existing gem instead.")
			end
			grp.gemList[#grp.gemList + 1] = newGemInstance(gd, params.level, params.quality)
			build.skillsTab:ProcessSocketGroup(grp)
			build.skillsTab:AddUndoState()
		elseif op == "remove_gem" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			local mi = math.floor(tonumber(params.gemIndex) or 0)
			local grp = groups[gi]
			if not grp or not grp.gemList[mi] then error("Invalid group/gem index") end
			table.remove(grp.gemList, mi)
			build.skillsTab:ProcessSocketGroup(grp)
			build.skillsTab:AddUndoState()
		elseif op == "replace_gem" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			local mi = math.floor(tonumber(params.gemIndex) or 0)
			local grp = groups[gi]
			if not grp or not grp.gemList[mi] then error("Invalid group/gem index") end
			local gd = findGemDataByNameOrId(params.gemName, params.gemId)
			if not gd then error("Gem not found: " .. tostring(params.gemName or params.gemId)) end
			local prev = grp.gemList[mi]
			local prevEnabled = (prev.enabled ~= false)
			local replacement = newGemInstance(gd, params.level or prev.level, params.quality or prev.quality)
			replacement.enabled = prevEnabled
			grp.gemList[mi] = replacement
			build.skillsTab:ProcessSocketGroup(grp)
			build.skillsTab:AddUndoState()
		elseif op == "apply_supports" then
			Upgrade.applySupports(params)
		elseif op == "apply_support_plan" then
			Upgrade.applySupportPlan(params)
		elseif op == "set_main_skill_context" then
			local gi = math.floor(tonumber(params.groupIndex) or 0)
			local grp = groups[gi]
			if not grp then error("Invalid groupIndex") end
			if params.mainActiveSkill ~= nil then
				grp.mainActiveSkill = math.max(1, math.floor(tonumber(params.mainActiveSkill) or 1))
			end
			if params.gemIndex ~= nil then
				local gm = grp.gemList[math.floor(tonumber(params.gemIndex) or 1)]
				if gm then
					if params.skillPart ~= nil then
						gm.skillPart = math.floor(tonumber(params.skillPart) or 1)
					end
					if params.statSetIndex ~= nil then
						local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
						gm.statSet = gm.statSet or {}
						local si = math.max(1, math.floor(tonumber(params.statSetIndex) or 1))
						gm.statSet.index = si
						if ge and ge.id then gm.statSet[ge.id] = si end
					end
					if params.count ~= nil then
						gm.count = math.max(1, math.min(50, math.floor(tonumber(params.count) or 1)))
					end
				end
			end
			build.skillsTab:ProcessSocketGroup(grp)
			build.skillsTab:AddUndoState()
		elseif op == "bulk_gem_level_quality" then
			local targetLvl = params.level and math.max(1, math.min(30, math.floor(tonumber(params.level) or 20))) or nil
			local targetQual = params.quality and math.max(0, math.min(23, math.floor(tonumber(params.quality) or 20))) or nil
			local onlyGroup = params.groupIndex and math.floor(tonumber(params.groupIndex) or 0) or nil
			for gi, grp in ipairs(groups) do
				if not onlyGroup or onlyGroup == gi then
					for _, gm in ipairs(grp.gemList or {}) do
						if targetLvl then
							local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
							local maxL = (ge and ge.levels and #ge.levels) or 20
							gm.level = math.min(maxL, targetLvl)
						end
						if targetQual then gm.quality = targetQual end
					end
					build.skillsTab:ProcessSocketGroup(grp)
				end
			end
			build.skillsTab:AddUndoState()
		elseif op == "list_minions" then
			local gi = math.floor(tonumber(params.groupIndex) or build.mainSocketGroup or 1)
			local mi = math.floor(tonumber(params.gemIndex) or 1)
			local grp = groups[gi]
			local gm = grp and grp.gemList and grp.gemList[mi]
			local ge = gm and (gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect))
			local out = {}
			if ge and type(ge.minionList) == "table" then
				for _, mId in ipairs(ge.minionList) do
					local mData = data.minions and data.minions[mId]
					out[#out + 1] = { id = mId, name = stripColorCodes(mData and mData.name or mId) }
				end
			end
			if #out == 0 and data.spectres then
				for mId, mData in pairs(data.spectres) do
					out[#out + 1] = { id = mId, name = stripColorCodes(mData and mData.name or mId) }
					if #out >= 60 then break end
				end
			end
			table.sort(out, function(a, b) return a.name < b.name end)
			return { minions = out, current = gm and gm.skillMinion or "" }
		elseif op == "set_minion" then
			local gi = math.floor(tonumber(params.groupIndex) or 1)
			local mi = math.floor(tonumber(params.gemIndex) or 1)
			local grp = groups[gi]
			if grp and grp.gemList[mi] then
				grp.gemList[mi].skillMinion = tostring(params.minionId or "")
				build.skillsTab:ProcessSocketGroup(grp)
				build.skillsTab:AddUndoState()
			end
		elseif op == "paste_group" then
			local text = tostring(params.text or "")
			if text == "" then error("empty socket group text") end
			local prevPaste = Paste
			Paste = function() return text end
			local ok, err = pcall(function() build.skillsTab:PasteSocketGroup(text) end)
			Paste = prevPaste
			if not ok then error(err) end
		else
			error("Unknown skill_action op: " .. tostring(op))
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "list_gems_ranked" then
		local gi = math.floor(tonumber(params.groupIndex) or build.mainSocketGroup or 1)
		local mode = tostring(params.mode or "support") -- "support" | "active"
		local search = tostring(params.search or ""):lower()
		local showAll = (params.showAll == true)
		local limit = math.max(10, math.min(1000, math.floor(tonumber(params.limit) or 40)))
		local explicitReplaceIdx = params.replaceGemIndex and math.floor(tonumber(params.replaceGemIndex) or 0) or 0
		local grp = build.skillsTab.socketGroupList[gi]
		if not grp then error("Invalid skill group index: " .. tostring(gi)) end

		local existingNames = {}
		for _, og in ipairs(build.skillsTab.socketGroupList) do
			for _, gm in ipairs(og.gemList or {}) do
				local n = (gm.nameSpec or (gm.gemData and gm.gemData.name) or ""):lower()
				if n ~= "" then existingNames[n] = (og == grp) and "same_group" or "other_group" end
			end
		end

		local baseOut = build.calcsTab.mainOutput or {}
		local baseDps = evalStatValue(baseOut, "CombinedDPS")
		local baseEhp = num(baseOut.TotalEHP)
		local baseSpiritUnres = num(baseOut.SpiritUnreserved)

		local candidates = {}
		local hiddenCount = 0
		local activeSkill = (mode == "support") and findActiveSkillForGroup(grp) or nil
		local seenActiveNames = {}
		for _, g in pairs(data.gems or {}) do
			local ge = g.grantedEffect
			if ge and g.name then
				local isSup = (ge.support == true)
				if (mode == "support" and isSup) or (mode == "active" and not isSup) then
					local idStr = tostring(g.id or "")
					local isHiddenNonPlayer = (g.hidden == true)
						or (ge.hidden == true)
						or (ge.fromItem == true)
						or (ge.isItemSkill == true)
						or (idStr:find("Unique") ~= nil)
						or (idStr:find("Triggered") ~= nil)
						or (idStr:find("Monster") ~= nil)
						or (idStr:find("Npc") ~= nil)
					-- Skill gems without a cut level come from items or ascendancies, or are retired
					if not showAll and ((mode == "active" and (isHiddenNonPlayer or num(g.Tier) <= 0)) or (mode == "support" and not Upgrade.gemExists(g))) then
						hiddenCount = hiddenCount + 1
					elseif search == "" or g.name:lower():find(search, 1, true) then
						local compatible = true
						if mode == "support" and activeSkill and calcLib and calcLib.canGrantedEffectSupportActiveSkill then
							local okSup, resSup = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, activeSkill)
							compatible = (okSup and resSup == true)
						end
						if compatible then
							if mode == "active" and not showAll then
								local nKey = g.name:lower()
								local prev = seenActiveNames[nKey]
								if not prev then
									seenActiveNames[nKey] = g
								else
									-- Prefer canonical player skill gem id over variant/shorter-flag entries
									local prevIsGem = tostring(prev.id or ""):find("SkillGem") == 1 or tostring(prev.id or ""):find("Metadata/") == 1
									local curIsGem = idStr:find("SkillGem") == 1 or idStr:find("Metadata/") == 1
									if (curIsGem and not prevIsGem) or (curIsGem == prevIsGem and idStr < tostring(prev.id or "")) then
										seenActiveNames[nKey] = g
									end
								end
							else
								candidates[#candidates + 1] = g
							end
						end
					end
				end
			end
		end
		if mode == "active" and not showAll then
			for _, g in pairs(seenActiveNames) do
				candidates[#candidates + 1] = g
			end
		end
		-- Deterministic ordering by gem ID (never pairs() order)
		table.sort(candidates, function(a, b)
			local aid, bid = tostring(a.id or a.name), tostring(b.id or b.name)
			if aid ~= bid then return aid < bid end
			return tostring(a.name) < tostring(b.name)
		end)

		local actionMode = "add"
		local replaceGemIndex = nil
		local replaceGemName = nil
		local results = {}
		local checkedCount = 0

		if mode == "support" and activeSkill then
			local prevMain = build.mainSocketGroup
			local prevCalcsGrp = build.calcsTab.input.skill_number
			build.mainSocketGroup = gi
			build.calcsTab.input.skill_number = gi
			local okBase, baseEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
			local curGrpOut = (okBase and baseEnv and baseEnv.player and baseEnv.player.output) or nil
			local gBaseDps = curGrpOut and evalStatValue(curGrpOut, "CombinedDPS") or baseDps
			local gBaseEhp = curGrpOut and num(curGrpOut.TotalEHP) or baseEhp
			local gBaseSpirit = curGrpOut and num(curGrpOut.SpiritUnreserved) or baseSpiritUnres

			-- Determine existing support slots and whether we should evaluate as a swap (B08)
			local supIndices = {}
			for idx, gm in ipairs(grp.gemList or {}) do
				local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
				if ge and ge.support == true then
					supIndices[#supIndices + 1] = idx
				end
			end

			if explicitReplaceIdx >= 1 and grp.gemList[explicitReplaceIdx] then
				actionMode = "swap"
				replaceGemIndex = explicitReplaceIdx
				local rg = grp.gemList[explicitReplaceIdx]
				replaceGemName = stripColorCodes(rg.nameSpec or (rg.gemData and rg.gemData.name) or ("Gem #" .. explicitReplaceIdx))
			elseif #supIndices >= 5 then
				actionMode = "swap"
				-- Find the weakest currently equipped support so swap score reflects real 1-for-1 replacement
				local weakestIdx = supIndices[1]
				local weakestLoss = math.huge
				for _, sIdx in ipairs(supIndices) do
					local saved = grp.gemList[sIdx]
					local wasEnabled = saved.enabled
					saved.enabled = false
					pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
					local okRm, rmEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
					local rmOut = (okRm and rmEnv and rmEnv.player and rmEnv.player.output) or nil
					saved.enabled = wasEnabled
					local rmDps = rmOut and evalStatValue(rmOut, "CombinedDPS") or gBaseDps
					local loss = gBaseDps - rmDps
					if loss < weakestLoss then
						weakestLoss = loss
						weakestIdx = sIdx
					end
				end
				replaceGemIndex = weakestIdx
				local rg = grp.gemList[weakestIdx]
				replaceGemName = stripColorCodes(rg.nameSpec or (rg.gemData and rg.gemData.name) or ("Gem #" .. weakestIdx))
			end

			local origLen = #grp.gemList
			local savedSlotGem = replaceGemIndex and grp.gemList[replaceGemIndex] or nil
			local savedSlotEnabled = savedSlotGem and (savedSlotGem.enabled ~= false) or true
			local savedSlotName = replaceGemName and replaceGemName:lower() or ""

			-- Evaluate ALL compatible supports deterministically (no alphabetical 35-gem cap!)
			for i = 1, #candidates do
				local g = candidates[i]
				checkedCount = checkedCount + 1
				local already = existingNames[g.name:lower()]
				if replaceGemIndex and g.name:lower() == savedSlotName then
					already = "same_slot"
				end
				local tempLvl = params.level or (savedSlotGem and savedSlotGem.level) or nil
				local tempQual = params.quality or (savedSlotGem and savedSlotGem.quality) or 20
				local tempGem = newGemInstance(g, tempLvl, tempQual)
				if replaceGemIndex then
					tempGem.enabled = savedSlotEnabled
					grp.gemList[replaceGemIndex] = tempGem
				else
					grp.gemList[origLen + 1] = tempGem
				end
				pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
				local okRun, runEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
				local out = (okRun and runEnv and runEnv.player and runEnv.player.output) or nil
				if replaceGemIndex then
					grp.gemList[replaceGemIndex] = savedSlotGem
				else
					grp.gemList[origLen + 1] = nil
				end
				local dpsDiff, dpsPct, ehpDiff, spiritDiff = 0, 0, 0, 0
				if out then
					local nd = evalStatValue(out, "CombinedDPS")
					local ne = num(out.TotalEHP)
					dpsDiff = nd - gBaseDps
					dpsPct = pctDiff(nd, gBaseDps)
					ehpDiff = ne - gBaseEhp
					spiritDiff = num(out.SpiritUnreserved) - gBaseSpirit
				end
				results[#results + 1] = {
					gemId = g.id,
					name = stripColorCodes(g.name),
					isSupport = true,
					needs = Upgrade.needs(g.grantedEffect, activeSkill),
					dpsDiff = dpsDiff,
					dpsPct = dpsPct,
					ehpDiff = ehpDiff,
					spiritDelta = spiritDiff,
					alreadyIn = already or "",
					actionMode = actionMode,
					replaceGemIndex = replaceGemIndex,
					replaceGemName = replaceGemName,
					rank = 0,
				}
			end
			pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
			build.mainSocketGroup = prevMain
			build.calcsTab.input.skill_number = prevCalcsGrp
			table.sort(results, function(a, b)
				if (#a.needs == 0) ~= (#b.needs == 0) then return #a.needs == 0 end
				if math.abs(a.dpsPct - b.dpsPct) > 0.01 then return a.dpsPct > b.dpsPct end
				if math.abs(a.dpsDiff - b.dpsDiff) > 0.5 then return a.dpsDiff > b.dpsDiff end
				return a.name < b.name
			end)
		else
			checkedCount = #candidates
			for i = 1, math.min(#candidates, limit) do
				local g = candidates[i]
				local defLvl = resolveSafeGemLevel(g)
				local lvlData = g.grantedEffect and g.grantedEffect.levels and (g.grantedEffect.levels[defLvl] or g.grantedEffect.levels[1])
				local spirit = lvlData and num(lvlData.spiritReservationFlat) or 0
				results[#results + 1] = {
					gemId = g.id,
					name = stripColorCodes(g.name),
					isSupport = (g.grantedEffect and g.grantedEffect.support == true) or false,
					defaultLevel = defLvl,
					dpsDiff = 0,
					dpsPct = 0,
					ehpDiff = 0,
					spiritDelta = -spirit,
					alreadyIn = existingNames[g.name:lower()] or "",
					actionMode = explicitReplaceIdx > 0 and "swap" or "add",
					replaceGemIndex = explicitReplaceIdx > 0 and explicitReplaceIdx or nil,
					rank = i,
				}
			end
		end
		local out = {}
		for i = 1, math.min(#results, limit) do
			results[i].rank = i
			out[#out + 1] = results[i]
		end
		return {
			groupIndex = gi,
			mode = mode,
			checkedCount = checkedCount,
			totalCompatible = #candidates,
			hiddenCount = hiddenCount,
			actionMode = actionMode,
			replaceGemIndex = replaceGemIndex,
			replaceGemName = replaceGemName,
			gems = out,
		}
	elseif cmd == "search_uniques_ranked" then
		local search = tostring(params.search or ""):lower()
		local slotFilter = tostring(params.slotName or "")
		local rollPct = math.max(0, math.min(100, tonumber(params.rollPct) or 50))
		local limit = math.max(5, math.min(60, math.floor(tonumber(params.limit) or 25)))
		local sortBy = tostring(params.sortBy or "dps")
		local showAllWeapons = (params.showAllWeapons == true)
		local reqVariant = params.variant and math.floor(tonumber(params.variant) or 0) or nil
		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
		baseOut = baseOut or build.calcsTab.mainOutput or {}
		local baseDps = evalStatValue(baseOut, "CombinedDPS")
		local baseEhp = evalStatValue(baseOut, "TotalEHP")
		local basePhysHit = evalStatValue(baseOut, "PhysicalMaximumHitTaken")
		local baseWeakHit = evalStatValue(baseOut, "LowestMaxHit")

		-- Determine compatible weapon classes for active main skill (B07)
		local allowedWeaponTypes = nil
		if not showAllWeapons and (slotFilter == "" or slotFilter == "Any" or slotFilter == "Weapon 1") then
			local gi = math.floor(tonumber(build.mainSocketGroup or 1))
			local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
			local as = grp and findActiveSkillForGroup(grp) or nil
			local ge = as and as.activeEffect and as.activeEffect.grantedEffect or nil
			if ge and type(ge.weaponTypes) == "table" then
				local anyAllowed = false
				local map = {}
				for wType, ok in pairs(ge.weaponTypes) do
					if ok and wType ~= "None" then
						map[wType] = true
						anyAllowed = true
					end
				end
				if anyAllowed then allowedWeaponTypes = map end
			elseif ge and ge.skillTypes and ge.skillTypes[SkillType.Spell] then
				allowedWeaponTypes = { ["Wand"] = true, ["Staff"] = true, ["Sceptre"] = true, ["Focus"] = true, ["Shield"] = true }
			end
		end

		local catKeys = {}
		for cat, list in pairs(data.uniques or {}) do
			if type(list) == "table" and cat ~= "generated" then
				catKeys[#catKeys + 1] = cat
			end
		end
		table.sort(catKeys)

		local matches = {}
		for _, cat in ipairs(catKeys) do
			local list = data.uniques[cat]
			for _, rawEntry in ipairs(list) do
				if type(rawEntry) == "string" and rawEntry ~= "" then
					local lowerRaw = rawEntry:lower()
					-- Uniques that no longer drop are only shown to someone who looks for them by name
					if (search == "" and not lowerRaw:find("source: no longer obtainable", 1, true)) or (search ~= "" and lowerRaw:find(search, 1, true)) then
						-- B18: Preserve Variant: / Selected Variant: lines so PoB 2 parses variants natively!
						local fullRaw = rawEntry:find("^Rarity:") and rawEntry or ("Rarity: UNIQUE\n" .. rawEntry)
						local okItem, parsed = pcall(function() return new("Item"):Item(fullRaw) end)
						if okItem and parsed and parsed.base then
							local bType = parsed.base.type or ""
							local isWeapon = (parsed.base.weapon ~= nil)
							local weaponOk = true
							if isWeapon and allowedWeaponTypes and not allowedWeaponTypes[bType] then
								weaponOk = false
							end
							if weaponOk and (slotFilter == "" or slotFilter == "Any" or matchesSlotType(bType, slotFilter)) then
								-- Select latest/current variant by default (or caller-requested variant)
								if type(parsed.variantList) == "table" and #parsed.variantList > 0 then
									if reqVariant and reqVariant >= 1 and reqVariant <= #parsed.variantList then
										parsed.variant = reqVariant
									else
										parsed.variant = #parsed.variantList
									end
								end
								parsed.range = rollPct / 100
								pcall(function() parsed:BuildAndParseRaw() end)
								local pSlot = ""
								pcall(function() pSlot = parsed:GetPrimarySlot() or "" end)
								local targetSlot = resolveTargetSlotForFilter(slotFilter, bType, pSlot, weaponSet)
								matches[#matches + 1] = {
									item = parsed,
									raw = parsed.raw or fullRaw,
									targetSlot = targetSlot,
									cat = cat,
								}
							end
						end
					end
				end
			end
		end

		table.sort(matches, function(a, b)
			local an = stripColorCodes(a.item.name or a.item.baseName or "")
			local bn = stripColorCodes(b.item.name or b.item.baseName or "")
			if an ~= bn then return an < bn end
			return a.cat < b.cat
		end)

		local ranked = {}
		for i = 1, #matches do
			local m = matches[i]
			local summary = itemSummary(m.item)
			local dpsDiff, dpsPct, ehpDiff, ehpPct, physHitPct, weakHitPct = 0, 0, 0, 0, 0, 0
			if build.itemsTab.slots[m.targetSlot] then
				local okRun, out = pcall(calcFunc, { repSlotName = m.targetSlot, repItem = m.item })
				if okRun and out then
					local nd = evalStatValue(out, "CombinedDPS")
					local ne = evalStatValue(out, "TotalEHP")
					local np = evalStatValue(out, "PhysicalMaximumHitTaken")
					local nw = evalStatValue(out, "LowestMaxHit")
					dpsDiff = nd - baseDps
					dpsPct = pctDiff(nd, baseDps)
					ehpDiff = ne - baseEhp
					ehpPct = pctDiff(ne, baseEhp)
					physHitPct = pctDiff(np, basePhysHit)
					weakHitPct = pctDiff(nw, baseWeakHit)
				end
			end
			ranked[#ranked + 1] = {
				name = summary.name,
				baseName = summary.baseName,
				type = summary.type,
				slotName = m.targetSlot,
				rarity = "UNIQUE",
				raw = m.raw,
				mods = summary.mods,
				variants = summary.variants or {},
				selectedVariant = summary.selectedVariant or 0,
				dpsDiff = dpsDiff,
				dpsPct = dpsPct,
				ehpDiff = ehpDiff,
				ehpPct = ehpPct,
				physHitPct = physHitPct,
				weakestHitPct = weakHitPct,
			}
		end
		table.sort(ranked, function(a, b)
			local av, bv = a.dpsPct, b.dpsPct
			if sortBy == "ehp" then av, bv = a.ehpPct, b.ehpPct
			elseif sortBy == "physHit" then av, bv = a.physHitPct, b.physHitPct
			elseif sortBy == "weakestHit" then av, bv = a.weakestHitPct, b.weakestHitPct end
			if math.abs(av - bv) > 0.05 then return av > bv end
			if math.abs(a.ehpPct - b.ehpPct) > 0.05 then return a.ehpPct > b.ehpPct end
			return a.name < b.name
		end)
		local outList = {}
		for i = 1, math.min(#ranked, limit) do
			outList[#outList + 1] = ranked[i]
		end
		return {
			checkedCount = #matches,
			totalMatches = #matches,
			totalScanned = #matches,
			rollPct = rollPct,
			sortBy = sortBy,
			uniques = outList,
		}
	elseif cmd == "crafter_catalog" then
		local slotName = tostring(params.slotName or "Ring 1")
		local rankAnoints = (params.rankAnoints == true)
		local allowFantasy = (params.allowFantasy == true)
		local itemLevel = math.max(1, math.min(100, math.floor(tonumber(params.itemLevel) or 82)))
		local anointSortBy = tostring(params.anointSortBy or "dps")
		if anointSortBy ~= "dps" and anointSortBy ~= "ehp" and anointSortBy ~= "physHit" and anointSortBy ~= "weakestHit" then
			anointSortBy = "dps"
		end

		local bases = {}
		local seenBaseNames = {}
		local baseKeys = {}
		for bk, _ in pairs(data.itemBases or {}) do
			baseKeys[#baseKeys + 1] = bk
		end
		table.sort(baseKeys)
		for _, bk in ipairs(baseKeys) do
			local bv = data.itemBases[bk]
			if type(bv) == "table" and bv.name and not bv.hidden and not (bv.tags and bv.tags.not_for_sale) and matchesSlotType(bv.type or "", slotName) then
				local bTags = type(bv.tags) == "table" and bv.tags or {}
				if not bTags.demigods and not bTags.not_for_sale then
					local cleanName = stripColorCodes(bv.name)
					if not seenBaseNames[cleanName] then
						seenBaseNames[cleanName] = true
						local rStr, rDex, rInt, wStats, aStats = CraftHelpers.formatBaseStats(bv)
						bases[#bases + 1] = {
							name = cleanName,
							type = bv.type or "",
							subType = bv.subType or "",
							reqLevel = bv.req and num(bv.req.level) or 1,
							reqStr = rStr,
							reqDex = rDex,
							reqInt = rInt,
							socketLimit = num(bv.socketLimit),
							implicit = bv.implicit and stripColorCodes(bv.implicit) or "",
							weaponStats = wStats,
							armourStats = aStats,
						}
					end
				end
			end
		end
		table.sort(bases, function(a, b)
			if a.reqLevel ~= b.reqLevel then return a.reqLevel > b.reqLevel end
			return a.name < b.name
		end)
		local trimmedBases = {}
		for i = 1, math.min(#bases, 120) do trimmedBases[#trimmedBases + 1] = bases[i] end

		local requestedBaseName = stripColorCodes(tostring(params.baseName or ""))
		local selectedBaseRaw = nil
		local selectedBaseMeta = nil
		if requestedBaseName ~= "" and data.getItemBase then
			local candRaw = data.getItemBase(requestedBaseName)
			if type(candRaw) == "table" and matchesSlotType(candRaw.type or "", slotName) then
				selectedBaseRaw = candRaw
			end
		end
		if not selectedBaseRaw and trimmedBases[1] and data.getItemBase then
			selectedBaseRaw = data.getItemBase(trimmedBases[1].name)
		end
		if selectedBaseRaw then
			local rStr, rDex, rInt, wStats, aStats = CraftHelpers.formatBaseStats(selectedBaseRaw)
			selectedBaseMeta = {
				name = stripColorCodes(selectedBaseRaw.name or ""),
				type = selectedBaseRaw.type or "",
				subType = selectedBaseRaw.subType or "",
				reqLevel = selectedBaseRaw.req and num(selectedBaseRaw.req.level) or 1,
				reqStr = rStr,
				reqDex = rDex,
				reqInt = rInt,
				socketLimit = num(selectedBaseRaw.socketLimit),
				implicit = selectedBaseRaw.implicit and stripColorCodes(selectedBaseRaw.implicit) or "",
				weaponStats = wStats,
				armourStats = aStats,
			}
		end

		local selectedTags = CraftHelpers.buildBaseTagSet(selectedBaseRaw)
		local archetype = CraftHelpers.detectBuildArchetype()

		local poolName = "Item"
		if slotName:find("^Jewel") then poolName = "Jewel"
		elseif slotName:find("^Flask") then poolName = "Flask"
		elseif slotName:find("^Charm") then poolName = "Charm" end

		local pool = data.itemMods and data.itemMods[poolName] or {}
		local poolKeys = {}
		for id, _ in pairs(pool) do poolKeys[#poolKeys + 1] = tostring(id) end
		table.sort(poolKeys)

		local modSearch = tostring(params.modSearch or ""):lower()
		local pGroups, sGroups = {}, {}
		local prefixes, suffixes = {}, {}

		for _, id in ipairs(poolKeys) do
			local m = pool[id]
			if type(m) == "table" and m[1] and (m.type == "Prefix" or m.type == "Suffix") then
				local lvl = num(m.level)
				local legal = allowFantasy or (m.source == nil and lvl <= itemLevel and CraftHelpers.canModSpawnOnTags(m, selectedTags))
				if legal then
					local clean = interpolateModRanges(m[1], 100)
					local rawLine = stripColorCodes(tostring(m[1]))
					local affixName = stripColorCodes(m.affix or "")
					if modSearch == "" or clean:lower():find(modSearch, 1, true) or affixName:lower():find(modSearch, 1, true) or tostring(m.group or ""):lower():find(modSearch, 1, true) then
						local grp = tostring(m.group or id)
						local targetMap = (m.type == "Prefix") and pGroups or sGroups
						local targetList = (m.type == "Prefix") and prefixes or suffixes
						local entry = targetMap[grp]
						if not entry then
							entry = {
								id = id,
								group = grp,
								affix = affixName,
								type = m.type,
								level = lvl,
								line = rawLine,
								preview = clean,
								metaTier = CraftHelpers.classifyModMetaTier(m, m.modTags, archetype, slotName),
								tiers = {},
							}
							targetMap[grp] = entry
							targetList[#targetList + 1] = entry
						end
						entry.tiers[#entry.tiers + 1] = {
							id = id,
							tier = 0,
							level = lvl,
							affix = affixName,
							line = rawLine,
							preview = clean,
						}
					end
				end
			end
		end

		local function finalizeGroups(list)
			for _, entry in ipairs(list) do
				table.sort(entry.tiers, function(a, b)
					if a.level ~= b.level then return a.level > b.level end
					return a.id > b.id
				end)
				for ti, tr in ipairs(entry.tiers) do
					tr.tier = ti
				end
				local top = entry.tiers[1]
				if top then
					entry.id = top.id
					entry.affix = top.affix
					entry.level = top.level
					entry.line = top.line
					entry.preview = top.preview
				end
			end
			local tierRank = { core = 1, popular = 2, [""] = 3 }
			table.sort(list, function(a, b)
				local ra = tierRank[a.metaTier or ""] or 3
				local rb = tierRank[b.metaTier or ""] or 3
				if ra ~= rb then return ra < rb end
				if a.preview ~= b.preview then return a.preview < b.preview end
				return a.group < b.group
			end)
		end
		finalizeGroups(prefixes)
		finalizeGroups(suffixes)

		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local sampleType = (selectedBaseMeta and selectedBaseMeta.type) or (trimmedBases[1] and trimmedBases[1].type) or ""
		local resolvedCrafterSlot = resolveTargetSlotForFilter(slotName, sampleType, "", weaponSet)
		local runeSlotKey = SLOT_TO_RUNE_TYPE[slotName] or SLOT_TO_RUNE_TYPE[resolvedCrafterSlot] or "armour"
		if SHIELD_TYPES[slotName] or SHIELD_TYPES[sampleType] then
			runeSlotKey = "shield"
		end
		local runes = {}
		local runeNames = {}
		for rName, _ in pairs(data.itemMods and data.itemMods.Runes or {}) do runeNames[#runeNames + 1] = tostring(rName) end
		table.sort(runeNames)
		for _, rName in ipairs(runeNames) do
			local rData = data.itemMods.Runes[rName]
			if type(rData) == "table" then
				local sub = rData[runeSlotKey]
					or (runeSlotKey == "shield" and rData["armour"])
					or (runeSlotKey == "body armour" and rData["armour"])
					or nil
				if type(sub) == "table" and sub[1] then
					runes[#runes + 1] = {
						name = stripColorCodes(rName),
						slotType = runeSlotKey,
						line = stripColorCodes(tostring(sub[1])),
					}
				end
			end
		end

		local corruptions = {}
		local corrKeys = {}
		for cId, _ in pairs(data.itemMods and data.itemMods.Corruption or {}) do corrKeys[#corrKeys + 1] = tostring(cId) end
		table.sort(corrKeys)
		for _, cId in ipairs(corrKeys) do
			local cData = data.itemMods.Corruption[cId]
			if type(cData) == "table" and cData[1] then
				if allowFantasy or CraftHelpers.canModSpawnOnTags(cData, selectedTags) then
					corruptions[#corruptions + 1] = {
						id = cId,
						line = stripColorCodes(tostring(cData[1])),
					}
				end
			end
		end
		table.sort(corruptions, function(a, b)
			if a.line ~= b.line then return a.line < b.line end
			return a.id < b.id
		end)

		local anoints = {}
		local anointCheckedCount, anointTotalCount = 0, 0
		if slotName == "Amulet" and build.spec and build.spec.nodes then
			local calcFunc, baseOut = nil, nil
			local baseDps, baseEhp, basePhysHit, baseWeakHit = 0, 0, 0, 0
			if rankAnoints then
				calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
				baseOut = baseOut or build.calcsTab.mainOutput or {}
				baseDps = dpsOf(baseOut)
				baseEhp = num(baseOut.TotalEHP)
				basePhysHit = num(evalStatValue(baseOut, "PhysicalMaximumHitTaken"))
				baseWeakHit = num(evalStatValue(baseOut, "LowestMaxHit"))
			end
			local nodeIds = {}
			for nid, n in pairs(build.spec.nodes) do
				if type(nid) == "number" and n.type == "Notable" and (not n.ascendancyName or n.ascendancyName == "") and n.dn and n.dn ~= "" then
					if not n.alloc and type(n.recipe) == "table" and #n.recipe >= 1 then
						nodeIds[#nodeIds + 1] = nid
					end
				end
			end
			table.sort(nodeIds)
			anointTotalCount = #nodeIds
			for _, nid in ipairs(nodeIds) do
				local n = build.spec.nodes[nid]
				local sdParts = {}
				for _, sl in ipairs(n.sd or {}) do sdParts[#sdParts + 1] = stripColorCodes(sl) end
				local recipeCopy = {}
				for _, em in ipairs(n.recipe or {}) do recipeCopy[#recipeCopy + 1] = tostring(em) end
				local dpsPct, ehpPct, physHitPct, weakestHitPct = 0, 0, 0, 0
				if rankAnoints and calcFunc then
					anointCheckedCount = anointCheckedCount + 1
					local okRun, out = pcall(calcFunc, { addNodes = { [n] = true } })
					if okRun and out then
						local nd = dpsOf(out)
						local ne = num(out.TotalEHP)
						local np = num(evalStatValue(out, "PhysicalMaximumHitTaken"))
						local nw = num(evalStatValue(out, "LowestMaxHit"))
						dpsPct = pctDiff(nd, baseDps)
						ehpPct = pctDiff(ne, baseEhp)
						physHitPct = pctDiff(np, basePhysHit)
						weakestHitPct = pctDiff(nw, baseWeakHit)
					end
				end
				anoints[#anoints + 1] = {
					nodeId = nid,
					name = stripColorCodes(n.dn),
					stats = table.concat(sdParts, "; "),
					recipe = recipeCopy,
					dpsPct = dpsPct,
					ehpPct = ehpPct,
					physHitPct = physHitPct,
					weakestHitPct = weakestHitPct,
				}
			end
			if rankAnoints then
				table.sort(anoints, function(a, b)
					local va, vb = a.dpsPct, b.dpsPct
					if anointSortBy == "ehp" then va, vb = a.ehpPct, b.ehpPct
					elseif anointSortBy == "physHit" then va, vb = a.physHitPct, b.physHitPct
					elseif anointSortBy == "weakestHit" then va, vb = a.weakestHitPct, b.weakestHitPct end
					if va ~= vb then return va > vb end
					if a.dpsPct ~= b.dpsPct then return a.dpsPct > b.dpsPct end
					return a.name < b.name
				end)
			else
				table.sort(anoints, function(a, b)
					if a.name ~= b.name then return a.name < b.name end
					return a.nodeId < b.nodeId
				end)
			end
			local topAnoints = {}
			for i = 1, math.min(#anoints, 80) do topAnoints[#topAnoints + 1] = anoints[i] end
			anoints = topAnoints
		end

		return {
			slotName = slotName,
			resolvedSlot = resolvedCrafterSlot,
			itemLevel = itemLevel,
			allowFantasy = allowFantasy,
			archetype = archetype,
			selectedBase = selectedBaseMeta,
			bases = trimmedBases,
			prefixes = prefixes,
			suffixes = suffixes,
			runes = runes,
			corruptions = corruptions,
			anoints = anoints,
			anointCheckedCount = anointCheckedCount,
			anointTotalCount = anointTotalCount,
			anointSortBy = anointSortBy,
		}
	elseif cmd == "crafter_build_item" then
		local action = tostring(params.action or "preview") -- preview | equip | bench
		local allowFantasy = (params.allowFantasy == true)
		local ilvl = math.max(1, math.min(100, math.floor(tonumber(params.itemLevel) or 82)))
		local baseName = stripColorCodes(tostring(params.baseName or ""))
		local baseInfo = (baseName ~= "" and data.getItemBase) and data.getItemBase(baseName) or nil
		if not baseInfo then
			error("Unknown item base: " .. tostring(baseName))
		end

		local reqPrefixes = type(params.prefixes) == "table" and params.prefixes or {}
		local reqSuffixes = type(params.suffixes) == "table" and params.suffixes or {}
		local reqPrefixIds = type(params.prefixIds) == "table" and params.prefixIds or {}
		local reqSuffixIds = type(params.suffixIds) == "table" and params.suffixIds or {}
		local reqSockets = math.max(0, math.floor(tonumber(params.sockets) or 0))

		if not allowFantasy then
			local slotNameHint = tostring(params.slotName or baseInfo.type or "")
			local poolName = "Item"
			if slotNameHint:find("^Jewel") or baseInfo.type == "Jewel" then poolName = "Jewel"
			elseif slotNameHint:find("^Flask") or baseInfo.type == "Flask" then poolName = "Flask"
			elseif slotNameHint:find("^Charm") or baseInfo.type == "Charm" then poolName = "Charm" end
			local pool = data.itemMods and data.itemMods[poolName] or {}
			local tagSet = CraftHelpers.buildBaseTagSet(baseInfo)
			local maxSock = num(baseInfo.socketLimit)
			if reqSockets > maxSock then
				error(string.format("Impossible item: %s supports at most %d rune socket(s), not %d. Enable 'Fantasy / Theorycraft Mods' to override.", baseName, maxSock, reqSockets))
			end
			if #reqPrefixes > 3 or #reqPrefixIds > 3 then
				error("Impossible item: Rare items can have at most 3 Prefixes. Enable 'Fantasy / Theorycraft Mods' to override.")
			end
			if #reqSuffixes > 3 or #reqSuffixIds > 3 then
				error("Impossible item: Rare items can have at most 3 Suffixes. Enable 'Fantasy / Theorycraft Mods' to override.")
			end
			local usedGroups = {}
			local function validateModObj(m, expectedType, label)
				if not m or type(m) ~= "table" or not m[1] then
					error("Impossible item: Unknown modifier '" .. tostring(label) .. "'. Enable 'Fantasy / Theorycraft Mods' to override.")
				end
				if m.type ~= expectedType then
					error(string.format("Impossible item: '%s' is not a %s. Enable 'Fantasy / Theorycraft Mods' to override.", label, expectedType))
				end
				if m.source ~= nil then
					error(string.format("Impossible item: '%s' is not a normal craftable mod. Enable 'Fantasy / Theorycraft Mods' to override.", label))
				end
				if num(m.level) > ilvl then
					error(string.format("Impossible item: '%s' requires Item Level %d (item is %d). Enable 'Fantasy / Theorycraft Mods' to override.", label, num(m.level), ilvl))
				end
				if not CraftHelpers.canModSpawnOnTags(m, tagSet) then
					error(string.format("Impossible item: '%s' cannot roll on %s. Enable 'Fantasy / Theorycraft Mods' to override.", label, baseName))
				end
				local grp = tostring(m.group or label)
				if usedGroups[grp] then
					error(string.format("Impossible item: duplicate modifier group '%s' cannot appear twice. Enable 'Fantasy / Theorycraft Mods' to override.", grp))
				end
				usedGroups[grp] = true
			end

			if #reqPrefixIds > 0 or #reqSuffixIds > 0 then
				for _, mid in ipairs(reqPrefixIds) do
					validateModObj(pool[tostring(mid)], "Prefix", tostring(mid))
				end
				for _, mid in ipairs(reqSuffixIds) do
					validateModObj(pool[tostring(mid)], "Suffix", tostring(mid))
				end
			elseif #reqPrefixes > 0 or #reqSuffixes > 0 then
				-- Build legal template index for raw-line validation
				local tplMap = { Prefix = {}, Suffix = {} }
				for id, m in pairs(pool) do
					if type(m) == "table" and m[1] and (m.type == "Prefix" or m.type == "Suffix") and m.source == nil and num(m.level) <= ilvl and CraftHelpers.canModSpawnOnTags(m, tagSet) then
						local tpl = CraftHelpers.normalizeModTemplate(m[1])
						local grp = tostring(m.group or id)
						if not tplMap[m.type][tpl] then
							tplMap[m.type][tpl] = { group = grp, mod = m }
						end
					end
				end
				for _, pl in ipairs(reqPrefixes) do
					local tpl = CraftHelpers.normalizeModTemplate(pl)
					local hit = tplMap.Prefix[tpl]
					if not hit then
						error(string.format("Impossible item: Prefix '%s' cannot roll on %s (iLvl %d). Enable 'Fantasy / Theorycraft Mods' to override.", tostring(pl), baseName, ilvl))
					end
					if usedGroups[hit.group] then
						error(string.format("Impossible item: duplicate modifier group '%s' cannot appear twice. Enable 'Fantasy / Theorycraft Mods' to override.", hit.group))
					end
					usedGroups[hit.group] = true
				end
				for _, sl in ipairs(reqSuffixes) do
					local tpl = CraftHelpers.normalizeModTemplate(sl)
					local hit = tplMap.Suffix[tpl]
					if not hit then
						error(string.format("Impossible item: Suffix '%s' cannot roll on %s (iLvl %d). Enable 'Fantasy / Theorycraft Mods' to override.", tostring(sl), baseName, ilvl))
					end
					if usedGroups[hit.group] then
						error(string.format("Impossible item: duplicate modifier group '%s' cannot appear twice. Enable 'Fantasy / Theorycraft Mods' to override.", hit.group))
					end
					usedGroups[hit.group] = true
				end
			end
		end

		local rawText = buildCleanItemText(params)
		local item = new("Item"):Item(rawText)
		if not item or not item.base then
			error("Could not parse crafted item text:\n" .. rawText)
		end
		local summary = itemSummary(item)
		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local slotName = (params.targetSlot and tostring(params.targetSlot) ~= "" and build.itemsTab.slots[tostring(params.targetSlot)])
			and tostring(params.targetSlot)
			or resolveTargetSlotForFilter(params.slotName, item.base and item.base.type or "", summary.resolvedSlot, weaponSet)
		if action == "bench" then
			build.itemsTab:AddItem(item, true)
			build.itemsTab:AddUndoState()
			runRecalc()
			return { rawText = rawText, item = summary, snapshot = extractSnapshot() }
		elseif action == "equip" then
			if not build.itemsTab.slots[slotName] then error("Unknown target slot: " .. tostring(slotName)) end
			build.itemsTab:AddItem(item, true)
			build.itemsTab.slots[slotName]:SetSelItemId(item.id)
			build.itemsTab:PopulateSlots()
			build.itemsTab:AddUndoState()
			runRecalc()
			return { rawText = rawText, item = summary, snapshot = extractSnapshot() }
		else
			if not build.itemsTab.slots[slotName] then error("Unknown target slot: " .. tostring(slotName)) end
			local evalSlotName = slotName
			if slotName:find("^Weapon 1") then
				evalSlotName = activeSlotKey("Weapon 1", weaponSet)
			elseif slotName:find("^Weapon 2") then
				evalSlotName = activeSlotKey("Weapon 2", weaponSet)
			end
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			local newOut = calcFunc({ repSlotName = evalSlotName, repItem = item })
			local equippedItem, reqWarnings = buildSlotComparisonMeta(item, slotName, baseOut, newOut)
			summary.resolvedSlot = slotName
			return {
				rawText = rawText,
				item = summary,
				equippedItem = equippedItem,
				reqWarnings = reqWarnings,
				slotName = slotName,
				base = extractVitals(baseOut),
				preview = extractVitals(newOut),
				deltas = extractDeltas(newOut, baseOut),
			}
		end
	elseif cmd == "get_calcs_overview" then
		local env = calcsEnv()
		local out = (env and env.player and env.player.output) or build.calcsTab.mainOutput or {}
		local v = extractVitals(out)
		-- Build exact mitigation curve parameters matching Modules/BreakdownGraph.lua:10-25
		local armourVal = num(out.Armour)
		local baseDR = num(out.BasePhysicalDamageReduction)
		local maxDR = num(out.PhysicalDamageReductionMax or 90)
		local overwhelm = num(out.PhysicalEnemyOverwhelm)
		local evasionVal = num(out.Evasion)
		local deflectionVal = num(out.DeflectionRating)
		local evadeCap = num(data.misc and data.misc.EvadeChanceCap or 95)
		local deflCap = num(data.misc and data.misc.DeflectionChanceCap or 75)
		local cfgAcc = math.max(1, math.floor(num(env and env.enemyDB and calcLib.val(env.enemyDB, "Accuracy")) + 0.5))
		local hitRef = math.max(500, math.floor(num(out.PhysicalEnemyDamage)))
		return {
			vitals = v,
			sections = {
				{
					title = "Offence",
					rows = {
						{ stat = "CombinedDPS", label = v.MinionDPS > 0 and "Minion DPS (each)" or "Combined DPS", value = v.CombinedDPS, fmt = "num" },
						{ stat = "TotalDPS", label = "Hit DPS", value = v.TotalDPS, fmt = "num" },
						{ stat = "FullDPS", label = "Full Combo DPS", value = v.FullDPS, fmt = "num", hide = v.FullDPS <= 0 },
						{ stat = "AverageDamage", label = "Average Damage (with misses)", value = v.AverageDamage, fmt = "num" },
						{ stat = "Speed", label = "Attack / Cast Rate", value = v.Speed, fmt = "dec2" },
						{ stat = "CritChance", label = "Effective Crit Chance", value = v.CritChance, fmt = "pct" },
						{ stat = "CritMultiplier", label = "Crit Multiplier", value = v.CritMultiplier * 100, fmt = "pct" },
						{ stat = "HitChance", label = "Hit Chance", value = v.HitChance, fmt = "pct" },
					},
				},
				{
					title = "Defence & Pools",
					rows = {
						{ stat = "TotalEHP", label = "Effective HP (eHP)", value = v.TotalEHP, fmt = "num" },
						{ stat = "Life", label = "Maximum Life", value = v.Life, fmt = "num" },
						{ stat = "EnergyShield", label = "Energy Shield", value = v.EnergyShield, fmt = "num" },
						{ stat = "Mana", label = "Maximum Mana", value = v.Mana, fmt = "num" },
						{ stat = "Spirit", label = "Spirit Pool", value = v.Spirit, fmt = "num" },
						{ stat = "SpiritUnreserved", label = "Spirit Unreserved", value = v.SpiritUnreserved, fmt = "num" },
						{ stat = "Armour", label = "Armour", value = v.Armour, fmt = "num" },
						{ stat = "Evasion", label = "Evasion Rating", value = v.Evasion, fmt = "num" },
						{ stat = "BlockChance", label = "Block Chance", value = v.BlockChance, fmt = "pct" },
						{ stat = "DeflectionRating", label = "Deflection Rating", value = v.Deflection, fmt = "num" },
						{ stat = "DeflectChance", label = "Deflect Chance", value = v.DeflectChance, fmt = "pct" },
					},
				},
				{
					title = "Resistances",
					rows = {
						{ stat = "FireResist", label = "Fire Resistance", value = v.FireResist, fmt = "pct" },
						{ stat = "ColdResist", label = "Cold Resistance", value = v.ColdResist, fmt = "pct" },
						{ stat = "LightningResist", label = "Lightning Resistance", value = v.LightningResist, fmt = "pct" },
						{ stat = "ChaosResist", label = "Chaos Resistance", value = v.ChaosResist, fmt = "pct", text = v.ChaosImmune == 1 and "Immune" or nil },
					},
				},
				{
					title = "Max Hit Taken",
					rows = {
						{ stat = "PhysicalMaximumHitTaken", label = "Physical Max Hit", value = v.PhysicalMaximumHitTaken, fmt = "num" },
						{ stat = "FireMaximumHitTaken", label = "Fire Max Hit", value = v.FireMaximumHitTaken, fmt = "num" },
						{ stat = "ColdMaximumHitTaken", label = "Cold Max Hit", value = v.ColdMaximumHitTaken, fmt = "num" },
						{ stat = "LightningMaximumHitTaken", label = "Lightning Max Hit", value = v.LightningMaximumHitTaken, fmt = "num" },
						{ stat = "ChaosMaximumHitTaken", label = "Chaos Max Hit", value = v.ChaosMaximumHitTaken, fmt = "num", text = v.ChaosImmune == 1 and "Immune" or nil },
					},
				},
				{
					title = "Attributes & Utility",
					rows = {
						{ stat = "Str", label = "Strength", value = v.Str, fmt = "num" },
						{ stat = "Dex", label = "Dexterity", value = v.Dex, fmt = "num" },
						{ stat = "Int", label = "Intelligence", value = v.Int, fmt = "num" },
						{ stat = "MovementSpeedMod", label = "Movement Speed", value = (v.MovementSpeedMod - 1) * 100, fmt = "pct" },
					},
				},
			},
			mitigationCurves = {
				armour = { armour = armourVal, baseDR = baseDR, maxDR = maxDR, overwhelm = overwhelm, refHit = hitRef },
				evasion = { evasion = evasionVal, cap = evadeCap, configAccuracy = cfgAcc },
				deflection = { deflection = deflectionVal, cap = deflCap, configAccuracy = cfgAcc },
			},
		}
	elseif cmd == "get_stat_breakdown" then
		local stat = tostring(params.stat or "CombinedDPS")
		local env = calcsEnv()
		local out = (env and env.player and env.player.output) or {}
		local lookupKey = stat
		if stat == "CombinedDPS" and (not env or not env.player or not env.player.breakdown or not env.player.breakdown[stat]) then
			lookupKey = "TotalDPS"
		end
		local v = extractVitals(out)
		local shown = v[stat] or num(out[stat] or out[lookupKey])
		if stat == "CritMultiplier" then shown = shown * 100 elseif stat == "MovementSpeedMod" then shown = (shown - 1) * 100 end
		local formulaLines = {}
		local rawBd = env and env.player and env.player.breakdown and env.player.breakdown[lookupKey]
		if type(rawBd) == "table" then
			for _, ln in ipairs(rawBd) do
				if type(ln) == "string" then
					local clean = stripColorCodes(ln)
					if clean ~= "" then formulaLines[#formulaLines + 1] = clean end
				elseif type(ln) == "table" and ln[1] then
					local clean = stripColorCodes(tostring(ln[1]))
					if clean ~= "" then formulaLines[#formulaLines + 1] = clean end
				end
			end
		end

		local modMap = {
			CombinedDPS = "Damage",
			TotalDPS = "Damage",
			AverageDamage = "Damage",
			CritChance = "CritChance",
			CritMultiplier = "CritMultiplier",
			Life = "Life",
			EnergyShield = "EnergyShield",
			Mana = "Mana",
			Spirit = "Spirit",
			Armour = "Armour",
			Evasion = "Evasion",
			FireResist = "FireResist",
			ColdResist = "ColdResist",
			LightningResist = "LightningResist",
			ChaosResist = "ChaosResist",
			Str = "Str",
			Dex = "Dex",
			Int = "Int",
			MovementSpeedMod = "MovementSpeed",
		}
		local modStat = modMap[stat] or stat
		local sources = { base = {}, inc = {}, more = {} }
		local modDB = env and env.player and env.player.modDB
		if modDB and modDB.Tabulate then
			for _, bucket in ipairs({ { "BASE", "base" }, { "INC", "inc" }, { "MORE", "more" } }) do
				local okT, rows = pcall(function() return modDB:Tabulate(bucket[1], nil, modStat) end)
				if okT and type(rows) == "table" then
					for _, r in ipairs(rows) do
						local src = stripColorCodes(tostring((r.mod and r.mod.source) or "Passive/Item"))
						sources[bucket[2]][#sources[bucket[2]] + 1] = {
							value = num(r.value),
							source = src,
							name = stripColorCodes(tostring((r.mod and r.mod.name) or modStat)),
						}
					end
				end
			end
		end
		return {
			stat = stat,
			value = shown,
			formulaLines = formulaLines,
			sources = sources,
		}
	elseif cmd == "trade_suggest_slot" or cmd == "trade_generate_query" or cmd == "trade_buy_similar" then
		local slotName = tostring(params.slotName or "Ring 1")
		local leagueKnown = (lastImportedLeague ~= "")
		local league = tostring(params.league or (leagueKnown and lastImportedLeague or "Standard"))
		if league:gsub("%s+", "") == "" then league = "Standard" end
		local mode = tostring(params.mode or "dps") -- dps | ehp | balanced | physHit | weakestHit
		if mode ~= "dps" and mode ~= "ehp" and mode ~= "balanced" and mode ~= "physHit" and mode ~= "weakestHit" then
			mode = "dps"
		end
		local filterMode = tostring(params.filterMode or "weighted")
		if filterMode ~= "weighted" and filterMode ~= "manual" then filterMode = "weighted" end
		local statusOpt = tostring(params.status or "securable")
		if statusOpt ~= "securable" and statusOpt ~= "available" and statusOpt ~= "online" and statusOpt ~= "any" then
			statusOpt = "securable"
		end
		local maxPrice = tonumber(params.maxPrice)
		local currency = tostring(params.currency or "divine")
		local okTH, tradeHelpers = pcall(LoadModule, "Classes/TradeHelpers")
		local slotCtrl = build.itemsTab.slots and build.itemsTab.slots[slotName]
		local curItem = slotCtrl and num(slotCtrl.selItemId) > 0 and build.itemsTab.items[slotCtrl.selItemId] or nil

		local categoryStr = nil
		if okTH and tradeHelpers and tradeHelpers.getTradeCategory then
			local okCat, cat = pcall(tradeHelpers.getTradeCategory, slotName, curItem)
			if okCat and type(cat) == "string" and cat ~= "" then
				categoryStr = cat
			end
		end
		if not categoryStr then
			categoryStr = SLOT_TO_TRADE_CAT[slotName] or "accessory.ring"
		end

		local encodedLeague = league:gsub("[^%w%-%.%_%~]", function(c)
			return string.format("%%%02X", string.byte(c))
		end):gsub(" ", "%%20")

		local function encodeTradeQuery(queryTable)
			local jsonStr = dkjson.encode(queryTable)
			local encoded = nil
			if okTH and tradeHelpers and tradeHelpers.B64GzipEncode then
				local okEnc, enc = pcall(tradeHelpers.B64GzipEncode, jsonStr)
				if okEnc and type(enc) == "string" and #enc > 0 then
					encoded = enc:gsub("=+$", "")
				end
			end
			if not encoded then
				local okGz, gz = pcall(Deflate, jsonStr, true)
				if okGz and gz and #gz > 0 then
					encoded = b64urlEncode(gz)
				else
					encoded = b64urlEncode(jsonStr)
				end
			end
			return jsonStr, "https://www.pathofexile.com/trade2/search/poe2/" .. encodedLeague .. "/" .. encoded
		end

		if cmd == "trade_buy_similar" then
			if not curItem then
				error("No item equipped in " .. slotName .. " to match similar listings.")
			end
			local isUnique = (curItem.rarity == "UNIQUE" or curItem.rarity == "RELIC")
			local filters = {}
			if maxPrice and maxPrice > 0 then
				filters.trade_filters = { filters = { price = { option = currency, max = maxPrice } } }
			end
			local queryTable = {
				status = { option = statusOpt },
				stats = { { type = "and", filters = {} } },
			}
			local matchedRows = {}
			if isUnique then
				local rawTitle = stripColorCodes(curItem.title or curItem.name or "")
				if not curItem.title or curItem.title == "" then
					rawTitle = rawTitle:match("^([^,]+)") or rawTitle
				end
				rawTitle = rawTitle:gsub("^Foulborn%s+", ""):gsub("%s+$", "")
				queryTable.name = rawTitle
				queryTable.type = stripColorCodes(curItem.baseName or "")
				matchedRows[#matchedRows + 1] = {
					id = "unique.name",
					label = queryTable.name .. (queryTable.type ~= "" and (" (" .. queryTable.type .. ")") or ""),
					weight = 1.0,
					dpsPct = 0,
					ehpPct = 0,
				}
			else
				filters.type_filters = { filters = { category = { option = categoryStr } } }
				local okBS, buySimilar = pcall(LoadModule, "Classes/CompareBuySimilar")
				if okBS and buySimilar and buySimilar.addModEntries then
					local modSources = {
						{ list = curItem.enchantModLines, type = "enchant" },
						{ list = curItem.implicitModLines, type = "implicit" },
						{ list = curItem.explicitModLines, type = "explicit" },
					}
					local okMod, modEntries = pcall(buySimilar.addModEntries, curItem, modSources)
					if okMod and type(modEntries) == "table" then
						for _, entry in ipairs(modEntries) do
							if #matchedRows >= 6 then break end
							if entry.tradeIds and #entry.tradeIds > 0 then
								local valObj = nil
								if entry.isOption and entry.value then
									valObj = { min = entry.value, max = entry.value }
								elseif entry.value then
									if entry.invert then
										valObj = { max = -math.floor(entry.value * 0.8) }
									else
										valObj = { min = math.floor(entry.value * 0.8) }
									end
								end
								if #entry.tradeIds == 1 then
									local f = { id = entry.tradeIds[1] }
									if valObj then f.value = valObj end
									queryTable.stats[1].filters[#queryTable.stats[1].filters + 1] = f
								else
									local cf = { type = "count", value = { min = 1 }, filters = {} }
									for _, tid in ipairs(entry.tradeIds) do
										local f = { id = tid }
										if valObj then f.value = valObj end
										cf.filters[#cf.filters + 1] = f
									end
									queryTable.stats[#queryTable.stats + 1] = cf
								end
								local lbl = (entry.formattedLines and entry.formattedLines[1]) and stripColorCodes(entry.formattedLines[1]) or entry.tradeIds[1]
								matchedRows[#matchedRows + 1] = {
									id = entry.tradeIds[1],
									label = lbl,
									weight = entry.value and math.floor(entry.value * 0.8) or 1,
									dpsPct = 0,
									ehpPct = 0,
								}
							end
						end
					end
				end
			end
			if next(filters) ~= nil then
				queryTable.filters = filters
			end
			local jsonStr, url = encodeTradeQuery(queryTable)
			return {
				slotName = slotName,
				league = league,
				leagueKnown = leagueKnown,
				mode = "similar",
				category = categoryStr,
				status = statusOpt,
				url = url,
				queryJson = jsonStr,
				weights = matchedRows,
			}
		end

		-- Shared slot-aware build analysis for trade_suggest_slot & trade_generate_query
		local isFlaskOrCharm = (slotName:find("^Flask") ~= nil or slotName:find("^Charm") ~= nil)
		if isFlaskOrCharm then
			if cmd == "trade_suggest_slot" then
				return {
					slotName = slotName,
					unsupported = true,
					unsupportedReason = "Weighted rare stat search isn't used for Flasks or Charms — browse Uniques or filter by base type directly on Trade2.",
					league = league,
					leagueKnown = leagueKnown,
					category = categoryStr,
					suggestions = {},
					baseOptions = {},
					ilvlPresets = { 0, 75, 79, 82 },
					resistDeficits = {},
					spiritNeeded = 0,
				}
			end
			error("Weighted rare stat search isn't available for " .. slotName .. ". Use the Unique Database or filter directly on Trade2.")
		end

		local calcFunc, liveOut = build.calcsTab:GetMiscCalculator()
		liveOut = liveOut or build.calcsTab.mainOutput or {}
		local resistState = extractResistState(liveOut)
		local archetype = CraftHelpers.detectBuildArchetype()
		local baseItemText = makeTradeBaseText(slotName)
		local requestedBaseType = stripColorCodes(tostring(params.baseType or ""))
		local probeBaseName = (requestedBaseType ~= "" and data.getItemBase and data.getItemBase(requestedBaseType)) and requestedBaseType or baseItemText
		local rawBlank = "Rarity: RARE\nBaseline\n" .. probeBaseName .. "\nImplicits: 0"
		local okBlank, blankItem = pcall(function() return new("Item"):Item(rawBlank) end)
		local probeRefItem = curItem or (okBlank and blankItem) or nil
		local curType = (probeRefItem and probeRefItem.base and probeRefItem.base.type) or (probeRefItem and probeRefItem.type) or ""
		if (not curItem or requestedBaseType ~= "") and probeRefItem and okTH and tradeHelpers and tradeHelpers.getTradeCategory then
			local okCat2, cat2 = pcall(tradeHelpers.getTradeCategory, slotName, probeRefItem)
			if okCat2 and type(cat2) == "string" and cat2 ~= "" then
				categoryStr = cat2
			end
		end
		local isOffhandOnly = OFFHAND_ONLY_TYPES[curType] == true
		local isWeaponSlot = (slotName:find("^Weapon") ~= nil) and not isOffhandOnly
		local targetTypeForBases = curType
		if targetTypeForBases == "" then
			if slotName == "Body Armour" or slotName == "Helmet" or slotName == "Gloves" or slotName == "Boots" or slotName == "Amulet" or slotName == "Belt" then
				targetTypeForBases = slotName
			elseif slotName:find("^Ring") then targetTypeForBases = "Ring" end
		end

		-- Collect union of base tags across matching non-hidden bases (or exact requestedBaseType)
		local unionTags = { default = true }
		local baseOptions = {}
		local seenBaseOpts = {}
		local baseKeys = {}
		for bk, _ in pairs(data.itemBases or {}) do baseKeys[#baseKeys + 1] = bk end
		table.sort(baseKeys)
		for _, bk in ipairs(baseKeys) do
			local bv = data.itemBases[bk]
			if type(bv) == "table" and bv.name and not bv.hidden then
				local bTags = type(bv.tags) == "table" and bv.tags or {}
				if not bTags.demigods and not bTags.not_for_sale then
					local matchType = (targetTypeForBases ~= "" and bv.type == targetTypeForBases) or (targetTypeForBases == "" and matchesSlotType(bv.type or "", slotName))
					if matchType then
						local bn = stripColorCodes(bv.name)
						if not seenBaseOpts[bn] then
							seenBaseOpts[bn] = true
							baseOptions[#baseOptions + 1] = {
								name = bn,
								reqLevel = bv.req and num(bv.req.level) or 1,
							}
						end
						if requestedBaseType == "" or bn == requestedBaseType then
							CraftHelpers.mergeBaseTagSets(unionTags, CraftHelpers.buildBaseTagSet(bv))
						end
					end
				end
			end
		end
		table.sort(baseOptions, function(a, b)
			if a.reqLevel ~= b.reqLevel then return a.reqLevel > b.reqLevel end
			return a.name < b.name
		end)
		local trimmedBaseNames = {}
		for i = 1, math.min(#baseOptions, 40) do trimmedBaseNames[#trimmedBaseNames + 1] = baseOptions[i].name end

		-- Discover strictly spawnable PoE 2 explicit trade hashes from data.itemMods.Item
		local spawnableHashes = {}
		local itemModPool = data.itemMods and data.itemMods.Item or {}
		local modKeys = {}
		for mk, _ in pairs(itemModPool) do modKeys[#modKeys + 1] = tostring(mk) end
		table.sort(modKeys)
		for _, mk in ipairs(modKeys) do
			local m = itemModPool[mk]
			if type(m) == "table" and m[1] and (m.type == "Prefix" or m.type == "Suffix") and m.source == nil and type(m.tradeHashes) == "table" then
				if CraftHelpers.canModSpawnOnTags(m, unionTags) then
					for h, _ in pairs(m.tradeHashes) do
						local hn = tonumber(h)
						if hn then
							local prev = spawnableHashes[hn]
							if not prev or num(m.level) > prev.maxLevel then
								spawnableHashes[hn] = {
									affixType = m.type,
									group = tostring(m.group or mk),
									maxLevel = num(m.level),
								}
							end
						end
					end
				end
			end
		end

		-- Map inactive weapon-set slots to the active hand so probes reflect active-skill scaling
		local activeWs = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local evalSlotName = slotName
		if slotName:find("^Weapon 1") then
			evalSlotName = activeSlotKey("Weapon 1", activeWs)
		elseif slotName:find("^Weapon 2") then
			evalSlotName = activeSlotKey("Weapon 2", activeWs)
		end
		local evalSlotCtrl = (build.itemsTab.slots and build.itemsTab.slots[evalSlotName]) or slotCtrl

		local baselineOut = liveOut
		if evalSlotCtrl and okBlank and blankItem and blankItem.base then
			local okBO, bo = pcall(calcFunc, { repSlotName = evalSlotName, repItem = blankItem })
			if okBO and bo then baselineOut = bo end
		end
		local baseDps = dpsOf(baselineOut)
		local baseEhp = num(baselineOut.TotalEHP)
		local basePhysHit = num(evalStatValue(baselineOut, "PhysicalMaximumHitTaken"))
		local baseWeakHit = num(evalStatValue(baselineOut, "LowestMaxHit"))

		-- Compute resist & Spirit deficits if removing current item
		local resistDeficits = {}
		local resSpecs = {
			{ key = "fire", outKey = "FireResist", id = "explicit.stat_3372524247", label = "+#% to Fire Resistance" },
			{ key = "cold", outKey = "ColdResist", id = "explicit.stat_4220027924", label = "+#% to Cold Resistance" },
			{ key = "lightning", outKey = "LightningResist", id = "explicit.stat_1671376347", label = "+#% to Lightning Resistance" },
		}
		for _, rs in ipairs(resSpecs) do
			local st = resistState[rs.key]
			if not (st and (st.locked or st.ignored)) then
				local cap = (st and num(st.max) > 0) and num(st.max) or 75
				local withoutVal = math.floor(num(baselineOut[rs.outKey]))
				if withoutVal < cap then
					resistDeficits[#resistDeficits + 1] = {
						key = rs.key,
						id = rs.id,
						label = rs.label,
						needed = cap - withoutVal,
					}
				end
			end
		end
		local spiritWithout = math.floor(num(baselineOut.SpiritUnreserved))
		local spiritNeeded = (spiritWithout < 0) and math.abs(spiritWithout) or 0

		local equippedWeaponDps = 0
		if curItem and isWeaponSlot and curItem.weaponData and curItem.weaponData[1] then
			local wd = curItem.weaponData[1]
			equippedWeaponDps = math.floor(num(wd.TotalDPS > 0 and wd.TotalDPS or (num(wd.PhysicalDPS) + num(wd.ElementalDPS) + num(wd.ChaosDPS))))
		end
		-- 2.2: the floor is what a rare really needs to equal the weapon in use, not 5% more weapon DPS
		local weaponTargets, weaponMods = {}, {}
		if equippedWeaponDps > 0 and cmd == "trade_suggest_slot" then
			local okNow, nowOut = pcall(calcFunc, { repSlotName = evalSlotName, repItem = curItem })
			if okNow and nowOut then
				weaponTargets = Upgrade.weaponTargets(evalSlotName, probeBaseName, unionTags, calcFunc, dpsOf(nowOut), archetype.primaryKind)
				weaponMods = Upgrade.modValues(curItem, evalSlotName, calcFunc, nowOut)
			end
		end
		local suggestedMinWeaponDps = weaponTargets[1] and weaponTargets[1].weaponDps or math.ceil(equippedWeaponDps * 1.05)
		local maxReqLevelDefault = math.max(1, math.floor(num(build.characterLevel or 100)))

		-- Match stat templates against equipped item lines for "On Current" vs "Missing Upgrade Lane"
		local curModTemplates = {}
		if curItem then
			for _, listName in ipairs({ "explicitModLines", "implicitModLines", "enchantModLines", "runeModLines" }) do
				for _, ml in ipairs(curItem[listName] or {}) do
					local rawLine = stripColorCodes(tostring(ml.line or ""))
					if rawLine ~= "" then
						local tpl = CraftHelpers.normalizeModTemplate(rawLine)
						curModTemplates[tpl] = rawLine
					end
				end
			end
		end

		local function scoreMode(dDps, dEhp, dPhys, dWeak)
			if mode == "ehp" then
				return dEhp * 1.0 + dDps * 0.15
			elseif mode == "balanced" then
				return dDps * 0.65 + dEhp * 0.65
			elseif mode == "physHit" then
				return dPhys * 1.0 + dEhp * 0.25 + dDps * 0.1
			elseif mode == "weakestHit" then
				return dWeak * 1.0 + dEhp * 0.25 + dDps * 0.1
			else
				return dDps * 1.0 + dEhp * 0.2
			end
		end

		local isArmourPiece = slotName == "Body Armour" or slotName == "Helmet" or slotName == "Gloves" or slotName == "Boots"
		local defenceNote = isArmourPiece and archetype.usesEs == false
			and string.format("Your build has %s Armour, %s Evasion and only %s Energy Shield, so energy shield modifiers are left out.", formatInt(num(liveOut.Armour)), formatInt(num(liveOut.Evasion)), formatInt(num(liveOut.EnergyShield))) or ""
		local statsOut = {}
		if evalSlotCtrl then
			for _, spec in ipairs(TRADE_STAT_SPECS) do
				local spawnMeta = spec.hash and spawnableHashes[spec.hash] or nil
				local skip = (spawnMeta == nil)
				if archetype.usesEs == false and isArmourPiece and (spec.kind == "es" or spec.kind == "esPct" or spec.kind == "armEsPct") then
					skip = true
				end
				if not skip and spec.resKey and resistState[spec.resKey] and (resistState[spec.resKey].locked or resistState[spec.resKey].ignored) then
					skip = true
				elseif not skip and spec.scope == "weapon" and not isWeaponSlot then
					skip = true
				elseif not skip and spec.scope == "nonweapon" and isWeaponSlot then
					skip = true
				elseif not skip and spec.scope == "boots" and slotName ~= "Boots" then
					skip = true
				end
				if not skip then
					local rawProbe = "Rarity: RARE\nProbe\n" .. probeBaseName .. "\nImplicits: 0\n" .. spec.test
					local okP, probeItem = pcall(function() return new("Item"):Item(rawProbe) end)
					if okP and probeItem and probeItem.base then
						local okCalc, outWith = pcall(calcFunc, { repSlotName = evalSlotName, repItem = probeItem })
						if okCalc and outWith then
							local dDps = pctDiff(dpsOf(outWith), baseDps)
							local dEhp = pctDiff(num(outWith.TotalEHP), baseEhp)
							local dPhys = pctDiff(num(evalStatValue(outWith, "PhysicalMaximumHitTaken")), basePhysHit)
							local dWeak = pctDiff(num(evalStatValue(outWith, "LowestMaxHit")), baseWeakHit)
							local score = scoreMode(dDps, dEhp, dPhys, dWeak)
							local perUnit = score / math.max(1, spec.sample)
							local metaTag = CraftHelpers.classifyTradeKindMeta(spec.kind, archetype, slotName)
							if perUnit > 0.0005 or spec.alwaysKeepMeta or metaTag == "core" then
								local w = math.max(0.05, math.floor(math.max(0, perUnit) * 10000 + 0.5) / 1000)
								if spec.alwaysKeepMeta and w < 0.5 then w = 0.5 end
								local specTpl = CraftHelpers.normalizeModTemplate(spec.test)
								local curLine = curModTemplates[specTpl] or ""
								statsOut[#statsOut + 1] = {
									id = spec.id,
									hash = spec.hash,
									label = spec.label,
									affixType = spawnMeta.affixType or "Explicit",
									metaTag = metaTag,
									weight = w,
									dpsPct = dDps,
									ehpPct = dEhp,
									physHitPct = dPhys,
									weakestHitPct = dWeak,
									onCurrent = (curLine ~= ""),
									currentLine = curLine,
									defaultState = "off",
								}
							end
						end
					end
				end
			end
		end

		local metaRank = { core = 1, meta = 2, [""] = 3 }
		table.sort(statsOut, function(a, b)
			local aCore = (a.metaTag == "core") and 0 or 1
			local bCore = (b.metaTag == "core") and 0 or 1
			if a.weight ~= b.weight then return a.weight > b.weight end
			if aCore ~= bCore then return aCore < bCore end
			local ma, mb = metaRank[a.metaTag or ""] or 3, metaRank[b.metaTag or ""] or 3
			if ma ~= mb then return ma < mb end
			return a.id < b.id
		end)
		for i, st in ipairs(statsOut) do
			if i <= 8 or st.metaTag == "core" then
				st.defaultState = "weight"
			else
				st.defaultState = "off"
			end
		end

		if cmd == "trade_suggest_slot" then
			return {
				slotName = slotName,
				unsupported = false,
				league = league,
				leagueKnown = leagueKnown,
				mode = mode,
				category = categoryStr,
				archetype = archetype,
				equippedName = curItem and stripColorCodes(curItem.name or "") or "",
				equippedBase = curItem and stripColorCodes(curItem.baseName or "") or probeBaseName,
				equippedWeaponDps = equippedWeaponDps,
				suggestedMinWeaponDps = suggestedMinWeaponDps,
				weaponTargets = weaponTargets,
				weaponMods = weaponMods,
				defenceNote = defenceNote,
				maxReqLevel = maxReqLevelDefault,
				baseOptions = trimmedBaseNames,
				ilvlPresets = { 0, 75, 79, 82 },
				resistDeficits = resistDeficits,
				spiritNeeded = spiritNeeded,
				suggestions = statsOut,
			}
		end

		-- trade_generate_query: assemble final weighted + required + floor filters
		local lookupById = {}
		for _, st in ipairs(statsOut) do lookupById[st.id] = st end

		local weightFilters = {}
		local emittedWeights = {}
		local andFilters = {}
		local emittedRequired = {}
		local usedAndIds = {}

		local reqSelected = type(params.selectedFilters) == "table" and params.selectedFilters or nil
		if reqSelected and #reqSelected > 0 then
			for _, sf in ipairs(reqSelected) do
				local sid = tostring(sf.id or "")
				local stMeta = lookupById[sid]
				local state = tostring(sf.state or "off")
				if stMeta and state ~= "off" then
					if state == "require" then
						local minVal = tonumber(sf.min)
						local entry = { id = sid }
						if minVal and minVal > 0 then entry.value = { min = minVal } end
						andFilters[#andFilters + 1] = entry
						usedAndIds[sid] = true
						emittedRequired[#emittedRequired + 1] = {
							id = sid,
							label = stMeta.label,
							min = minVal,
						}
					elseif state == "weight" and filterMode == "weighted" then
						local w = tonumber(sf.weight) or stMeta.weight
						if w > 0 then
							weightFilters[#weightFilters + 1] = { id = sid, value = { weight = w } }
							emittedWeights[#emittedWeights + 1] = {
								id = sid,
								label = stMeta.label,
								weight = w,
								dpsPct = stMeta.dpsPct,
								ehpPct = stMeta.ehpPct,
							}
						end
					end
				end
			end
		elseif filterMode == "weighted" then
			for i = 1, math.min(#statsOut, 10) do
				local st = statsOut[i]
				weightFilters[#weightFilters + 1] = { id = st.id, value = { weight = st.weight } }
				emittedWeights[#emittedWeights + 1] = {
					id = st.id,
					label = st.label,
					weight = st.weight,
					dpsPct = st.dpsPct,
					ehpPct = st.ehpPct,
				}
			end
		end

		if params.keepResistsCapped == true then
			for _, rd in ipairs(resistDeficits) do
				if not usedAndIds[rd.id] and spawnableHashes[tonumber(rd.id:match("%d+"))] then
					andFilters[#andFilters + 1] = { id = rd.id, value = { min = rd.needed } }
					usedAndIds[rd.id] = true
					emittedRequired[#emittedRequired + 1] = {
						id = rd.id,
						label = rd.label .. " (keep capped)",
						min = rd.needed,
					}
				end
			end
		end
		if params.keepSpiritNonNegative == true and spiritNeeded > 0 then
			if not usedAndIds["explicit.stat_3981240776"] and spawnableHashes[3981240776] then
				andFilters[#andFilters + 1] = { id = "explicit.stat_3981240776", value = { min = spiritNeeded } }
				usedAndIds["explicit.stat_3981240776"] = true
				emittedRequired[#emittedRequired + 1] = {
					id = "explicit.stat_3981240776",
					label = "+# to Spirit (keep Spirit >= 0)",
					min = spiritNeeded,
				}
			end
		end

		local filters = {
			type_filters = {
				filters = {
					category = { option = categoryStr },
					rarity = { option = "nonunique" },
				},
			},
		}
		local floors = {}
		local minIlvl = tonumber(params.minIlvl)
		if minIlvl and minIlvl > 0 then
			filters.type_filters.filters.ilvl = { min = math.floor(minIlvl) }
			floors.minIlvl = math.floor(minIlvl)
		end
		local maxReqLevel = tonumber(params.maxReqLevel)
		if maxReqLevel and maxReqLevel > 0 then
			filters.req_filters = { disabled = false, filters = { lvl = { max = math.floor(maxReqLevel) } } }
			floors.maxReqLevel = math.floor(maxReqLevel)
		end
		local minWeaponDps = tonumber(params.minWeaponDps)
		if isWeaponSlot and minWeaponDps and minWeaponDps > 0 then
			filters.equipment_filters = { disabled = false, filters = { dps = { min = math.floor(minWeaponDps) } } }
			floors.minWeaponDps = math.floor(minWeaponDps)
		end
		if maxPrice and maxPrice > 0 then
			filters.trade_filters = { filters = { price = { option = currency, max = maxPrice } } }
			floors.maxPrice = maxPrice
			floors.currency = currency
		end

		local statsGroups = {}
		if #andFilters > 0 then
			statsGroups[#statsGroups + 1] = { type = "and", filters = andFilters }
		end
		if filterMode == "weighted" and #weightFilters > 0 then
			statsGroups[#statsGroups + 1] = { type = "weight", filters = weightFilters, value = { min = 0.01 } }
		end
		if #statsGroups == 0 then
			statsGroups[#statsGroups + 1] = { type = "and", filters = {} }
		end

		local queryTable = {
			status = { option = statusOpt },
			stats = statsGroups,
			filters = filters,
		}
		if requestedBaseType ~= "" then
			queryTable.type = requestedBaseType
			floors.baseType = requestedBaseType
		end
		local jsonStr, url = encodeTradeQuery(queryTable)
		return {
			slotName = slotName,
			league = league,
			leagueKnown = leagueKnown,
			mode = mode,
			filterMode = filterMode,
			category = categoryStr,
			status = statusOpt,
			url = url,
			queryJson = jsonStr,
			weights = emittedWeights,
			requiredFilters = emittedRequired,
			floors = floors,
		}
	elseif cmd == "party_action" then
		local op = tostring(params.op or "get")
		local function partyState()
			local state = extractPartyState()
			state.common = Upgrade.partyCommon(state)
			return state
		end
		if op == "get" then
			return partyState()
		elseif op == "clear" then
			applyPartyState({
				partyMemberStats = "",
				auras = "",
				curses = "",
				warcries = "",
				links = "",
				enemyCond = "",
				enemyMods = "",
				appendNotReplace = false,
			})
			runRecalc()
			return { party = partyState(), snapshot = extractSnapshot() }
		elseif op == "set" then
			local cur = extractPartyState()
			for _, k in ipairs({ "partyMemberStats", "auras", "curses", "warcries", "links", "enemyCond", "enemyMods", "appendNotReplace" }) do
				if params[k] ~= nil then cur[k] = params[k] end
			end
			if type(params.common) == "table" then Upgrade.setPartyCommon(cur, params.common) end
			applyPartyState(cur)
			runRecalc()
			return { party = partyState(), snapshot = extractSnapshot() }
		else
			error("Unknown party_action op: " .. op)
		end
	elseif cmd == "tree_action" then
		local op = params.op
		local maxAllocMode = getWeaponSetCount()
		if op == "set_alloc_mode" then
			local am = math.max(0, math.min(maxAllocMode, math.floor(tonumber(params.allocMode) or 0)))
			build.spec.allocMode = am
			build.spec:BuildAllDependsAndPaths()
			runRecalc()
			return extractSnapshot()
		elseif op == "power_report" then
			local stat = tostring(params.stat or "CombinedDPS")
			local maxDepth = math.max(1, math.min(8, math.floor(tonumber(params.maxDepth) or 6)))
			local limit = math.max(5, math.min(40, math.floor(tonumber(params.limit) or 15)))
			local word = HEAT_WORDS[stat]
			local function pickStat(out)
				local v = word and 0 or evalStatValue(out, stat)
				if v == nil then
					error("Unknown ranking stat: " .. tostring(stat))
				end
				return v
			end
			-- Validate stat key immediately (B20: never silently fall back to DPS)
			pickStat(build.calcsTab and build.calcsTab.mainOutput or {})
			if (stat == "CombinedDPS" or stat == "TotalDPS") and pickStat(build.calcsTab and build.calcsTab.mainOutput or {}) <= 0 then
				autoSelectBestMainSkill()
			end
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			baseOut = baseOut or build.calcsTab.mainOutput or {}
			local baseVal = pickStat(baseOut)
			local candidates = reachableNotables(maxDepth)
			local results = {}
			local maxPerPt = 0
			local maxEval = math.min(#candidates, 220)
			for i = 1, maxEval do
				local n = candidates[i]
				local add = {}
				local pathIds = {}
				for _, pn in ipairs(n.path) do
					add[pn] = true
					pathIds[#pathIds + 1] = pn.id
				end
				local text
				for _, sl in ipairs(word and n.sd or {}) do
					local line = stripColorCodes(sl)
					if line:find(word) then text = text and (text .. "; " .. line) or line end
				end
				local okRun, newOut
				if text or not word then okRun, newOut = pcall(calcFunc, { addNodes = add }) end
				if okRun and newOut then
					local newVal = text and 1 or pickStat(newOut)
					local diff = newVal - baseVal
					-- There is no percentage of nothing: from 0 the gain itself is ranked
					local pct = baseVal == 0 and diff or pctDiff(newVal, baseVal)
					local pts = #n.path
					local perPt = pct / math.max(1, pts)
					if perPt > maxPerPt then maxPerPt = perPt end
					if diff > 0.01 or pct > 0.5 then
						results[#results + 1] = {
							rank = 0,
							nodeId = n.id,
							name = stripColorCodes(n.dn or n.name or ""),
							type = n.type or "Notable",
							points = pts,
							pathIds = pathIds,
							diff = diff,
							pct = pct,
							perPointPct = perPt,
							text = text,
							dpsPct = pctDiff(evalStatValue(newOut, "CombinedDPS"), evalStatValue(baseOut, "CombinedDPS")),
							ehpPct = pctDiff(num(newOut.TotalEHP), num(baseOut.TotalEHP)),
						}
					end
				end
			end
			table.sort(results, function(a, b)
				if math.abs(a.perPointPct - b.perPointPct) > 0.001 then return a.perPointPct > b.perPointPct end
				return a.nodeId < b.nodeId
			end)
			local top = {}
			local scores = {}
			for i, r in ipairs(results) do
				r.rank = i
				local norm = maxPerPt > 0 and math.min(1, r.perPointPct / maxPerPt) or 0
				scores[tostring(r.nodeId)] = math.floor(norm * 1000 + 0.5) / 1000
				if i <= limit then
					top[#top + 1] = r
				end
			end
			local emptyReason = ""
			if #top == 0 then
				if (stat == "CombinedDPS" or stat == "TotalDPS") and baseVal <= 0 then
					emptyReason = "Choose a damaging Main Skill first."
				elseif word then
					emptyReason = string.format("No notable within %d passive points mentions %s.", maxDepth, stat)
				elseif maxDepth >= 8 then
					emptyReason = "No notables within maximum reach (8 pts) increase this stat from your current tree."
				else
					emptyReason = string.format("No notables within %d passive points increase this stat. Try widening reach to 8 pts.", maxDepth)
				end
			end
			return {
				stat = stat,
				maxDepth = maxDepth,
				evaluated = maxEval,
				totalCandidates = #candidates,
				baseValue = baseVal,
				emptyReason = emptyReason,
				top = top,
				scores = scores,
			}
		elseif op == "plan" then
			return Upgrade.treePlans(params)
		elseif op == "apply_plan" then
			Upgrade.changeTree(params.refunds, params.adds)
			build.spec:AddUndoState()
			runRecalc()
			return extractSnapshot()
		elseif op == "migrate_version" then
			local targetVer = tostring(params.version or latestTreeVersion or "1_0")
			if build.treeTab and build.treeTab.ConvertToVersion then
				local okConv, errConv = pcall(function()
					build.treeTab:ConvertToVersion(targetVer, true, false)
				end)
				if not okConv then
					error("Tree migration failed: " .. tostring(errConv))
				end
			else
				error("ConvertToVersion unavailable on build.treeTab")
			end
			if build.spec and build.spec.BuildAllDependsAndPaths then
				pcall(function() build.spec:BuildAllDependsAndPaths() end)
			end
			runRecalc()
			return extractSnapshot()
		end

		local nodeId = tonumber(params.nodeId)
		local node = nodeId and build.spec.nodes[nodeId]
		if not node then error("Unknown passive node id: " .. tostring(params.nodeId)) end

		if op == "preview" then
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			local isAlloc = (node.alloc == true)
			local deltaList = {}
			local override = {}
			if isAlloc then
				local rem = {}
				if not isStartNode(node) then
					deltaList = refundedNodes(node)
					for _, id in ipairs(deltaList) do rem[build.spec.nodes[id]] = true end
				end
				override = { removeNodes = rem }
			else
				local add = {}
				for _, pn in ipairs(node.path or {}) do
					add[pn] = true
					deltaList[#deltaList + 1] = pn.id
				end
				override = { addNodes = add }
			end
			local newOut = calcFunc(override)
			return {
				nodeId = nodeId,
				name = stripColorCodes(node.dn or node.name or ""),
				action = isStartNode(node) and "start" or isAlloc and "refund" or "allocate",
				pointDelta = isAlloc and -(#deltaList) or (#deltaList),
				affectedIds = deltaList,
				base = extractVitals(baseOut),
				preview = extractVitals(newOut),
				deltas = extractDeltas(newOut, baseOut),
			}
		elseif op == "toggle" then
			local prevMode = build.spec.allocMode
			if params.allocMode ~= nil then
				build.spec.allocMode = math.max(0, math.min(maxAllocMode, math.floor(tonumber(params.allocMode) or 0)))
			end
			if node.alloc then
				if isStartNode(node) then
					error("This is a starting point of your class or ascendancy, so it cannot be refunded.")
				end
				build.spec:DeallocNode(node)
			else
				allocPassive(node)
			end
			if params.allocMode ~= nil then
				build.spec.allocMode = prevMode
			end
			build.spec:AddUndoState()
			runRecalc()
			return extractSnapshot()
		elseif op == "set_attribute" then
			local attr = tostring(params.attribute or "Strength")
			local idx = build.spec:GetAttributeIndexForNodeId(nodeId, attr)
			if not idx then error("Attribute not unlocked for node: " .. attr) end
			build.spec:SwitchAttributeNode(nodeId, idx)
			build.spec.attributeIndex = idx
			local prevMode = build.spec.allocMode
			if params.allocMode ~= nil then
				build.spec.allocMode = math.max(0, math.min(maxAllocMode, math.floor(tonumber(params.allocMode) or 0)))
			end
			if not node.alloc then
				build.spec:AllocNode(node)
			else
				build.spec:BuildAllDependsAndPaths()
			end
			if params.allocMode ~= nil then
				build.spec.allocMode = prevMode
			end
			build.spec:AddUndoState()
			runRecalc()
			return extractSnapshot()
		elseif op == "set_quest_variant" then
			local effectId = tonumber(params.effectId) or 0
			if effectId == 0 then
				if node.alloc then build.spec:DeallocNode(node) end
			else
				build.spec:SwitchVariantNode(nodeId, effectId)
				if node.alloc then
					build.spec:BuildAllDependsAndPaths()
				else
					build.spec:AllocNode(node)
				end
			end
			build.spec:AddUndoState()
			runRecalc()
			return extractSnapshot()
		elseif op == "socket_jewel_preview" then
			local slotName = "Jewel " .. tostring(nodeId)
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			baseOut = baseOut or build.calcsTab.mainOutput or {}
			local baseDps = dpsOf(baseOut)
			local baseEhp = num(baseOut.TotalEHP)
			local slotCtrl = build.itemsTab.slots and build.itemsTab.slots[slotName]
			local curId = slotCtrl and num(slotCtrl.selItemId) or 0
			local equippedSet = {}
			for _, sc in pairs(build.itemsTab.slots or {}) do
				local id = num(sc.selItemId)
				if id > 0 then equippedSet[id] = true end
			end
			local candidates = {}
			for _, iid in ipairs(build.itemsTab.itemOrderList or {}) do
				local it = build.itemsTab.items[iid]
				if it and it.base and it.base.type == "Jewel" and iid ~= curId and not equippedSet[iid] then
					local dpsDiff, dpsPct, ehpDiff, ehpPct = 0, 0, 0, 0
					if slotCtrl then
						local okC, newOut = pcall(calcFunc, { repSlotName = slotName, repItem = it })
						if okC and newOut then
							local nd = dpsOf(newOut)
							local ne = num(newOut.TotalEHP)
							dpsDiff = nd - baseDps
							dpsPct = pctDiff(nd, baseDps)
							ehpDiff = ne - baseEhp
							ehpPct = pctDiff(ne, baseEhp)
						end
					end
					local s = itemSummary(it)
					candidates[#candidates + 1] = {
						itemId = iid,
						name = s.name,
						baseName = s.baseName,
						rarity = s.rarity,
						mods = s.mods,
						raw = s.raw,
						dpsDiff = dpsDiff,
						dpsPct = dpsPct,
						ehpDiff = ehpDiff,
						ehpPct = ehpPct,
					}
				end
			end
			table.sort(candidates, function(a, b)
				if math.abs(a.dpsPct - b.dpsPct) > 0.05 then return a.dpsPct > b.dpsPct end
				return a.ehpPct > b.ehpPct
			end)
			return {
				nodeId = nodeId,
				slotName = slotName,
				currentItemId = curId,
				candidates = candidates,
			}
		else
			error("Unknown tree_action op: " .. tostring(op))
		end
	elseif cmd == "survival_fixes" then
		return Upgrade.survivalFixes()
	elseif cmd == "gem_text" then
		if params.skills then return Upgrade.gemLinks(params) end
		return Upgrade.gemText()
	elseif cmd == "gem_info" then
		return Upgrade.gemInfo(params.gemId)
	elseif cmd == "build_advice" then
		return Upgrade.buildAdvice(params)
	elseif cmd == "support_plan" then
		return Upgrade.supportPlan(params)
	elseif cmd == "support_swaps" then
		return Upgrade.supportSwaps(params)
	elseif cmd == "budget_plan" then
		return Upgrade.budgetPlan(params)
	elseif cmd == "coach_analyze" then
		local mainOut = build.calcsTab and build.calcsTab.mainOutput or {}
		local rs = extractResistState(mainOut)
		local hints = extractCoachHints(mainOut, rs)
		local supportUpgrades = {}
		local gi = math.floor(tonumber(build.mainSocketGroup or 1))
		local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
		local activeSkill = grp and findActiveSkillForGroup(grp) or nil
		local baseDps = dpsOf(mainOut)
		if grp and activeSkill and baseDps > 0 then
			local existingNames = {}
			for _, og in ipairs(build.skillsTab.socketGroupList) do
				for _, gm in ipairs(og.gemList or {}) do
					local n = (gm.nameSpec or (gm.gemData and gm.gemData.name) or ""):lower()
					if n ~= "" then existingNames[n] = true end
				end
			end
			local curStr, curDex, curInt = num(mainOut.Str), num(mainOut.Dex), num(mainOut.Int)
			local baseSpirit = num(mainOut.SpiritUnreserved)
			local baseRegen = num(mainOut.ManaRegenRecovery)
			local baseLeech = gainOf(mainOut, "Mana")
			local baseRecovery = baseRegen + baseLeech
			local candidates = {}
			for _, g in pairs(data.gems or {}) do
				local ge = g.grantedEffect
				if ge and ge.support == true and g.name and Upgrade.gemExists(g) and not existingNames[g.name:lower()] then
					local okSup, resSup = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, activeSkill)
					if okSup and resSup == true and #Upgrade.needs(ge, activeSkill) == 0 then
						candidates[#candidates + 1] = g
					end
				end
			end
			table.sort(candidates, function(a, b)
				return tostring(a.id or a.name) < tostring(b.id or b.name)
			end)
			local prevMain = build.mainSocketGroup
			local prevCalcsGrp = build.calcsTab.input and build.calcsTab.input.skill_number or prevMain
			local supIndices = {}
			for idx, gm in ipairs(grp.gemList or {}) do
				local ge = gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect)
				if ge and ge.support == true then supIndices[#supIndices + 1] = idx end
			end
			local replaceIdx = nil
			local replaceName = nil
			if #supIndices >= 5 then
				local weakestIdx, weakestLoss = supIndices[1], math.huge
				for _, sIdx in ipairs(supIndices) do
					local saved = grp.gemList[sIdx]
					local wasEn = saved.enabled
					saved.enabled = false
					pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
					build.mainSocketGroup = gi
					if build.calcsTab.input then build.calcsTab.input.skill_number = gi end
					local okRm, rmEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
					saved.enabled = wasEn
					local rmOut = (okRm and rmEnv and rmEnv.player and rmEnv.player.output) or nil
					local rmDps = rmOut and evalStatValue(rmOut, "CombinedDPS") or baseDps
					local loss = baseDps - rmDps
					if loss < weakestLoss then
						weakestLoss = loss
						weakestIdx = sIdx
					end
				end
				replaceIdx = weakestIdx
				local rg = grp.gemList[weakestIdx]
				replaceName = stripColorCodes(rg.nameSpec or (rg.gemData and rg.gemData.name) or ("Gem #" .. weakestIdx))
			end
			local origLen = #grp.gemList
			local savedGem = replaceIdx and grp.gemList[replaceIdx] or nil
			local resolvedGrpLabel = (type(grp.label) == "string" and grp.label:match("%S") and stripColorCodes(grp.label))
				or (type(grp.displayName) == "string" and grp.displayName:match("%S") and stripColorCodes(grp.displayName))
				or (activeSkill.activeEffect and activeSkill.activeEffect.grantedEffect and stripColorCodes(activeSkill.activeEffect.grantedEffect.name))
				or ("Skill #" .. gi)
			for i = 1, #candidates do
				local g = candidates[i]
				local lvl = resolveSafeGemLevel(g)
				local ld = g.grantedEffect.levels and g.grantedEffect.levels[lvl]
				local reqLvl = ld and num(ld.levelRequirement) or 1
				local rStr = (g.reqStr and g.reqStr > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqStr, true) or 0
				local rDex = (g.reqDex and g.reqDex > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqDex, true) or 0
				local rInt = (g.reqInt and g.reqInt > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqInt, true) or 0
				if rStr <= curStr and rDex <= curDex and rInt <= curInt then
					local tempGem = newGemInstance(g, lvl, 0)
					if replaceIdx then
						tempGem.enabled = savedGem and (savedGem.enabled ~= false) or true
						grp.gemList[replaceIdx] = tempGem
					else
						grp.gemList[origLen + 1] = tempGem
					end
					pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
					build.mainSocketGroup = gi
					if build.calcsTab.input then build.calcsTab.input.skill_number = gi end
					local okRun, runEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
					local out = (okRun and runEnv and runEnv.player and runEnv.player.output) or nil
					if replaceIdx then
						grp.gemList[replaceIdx] = savedGem
					else
						grp.gemList[origLen + 1] = nil
					end
					if out then
						local nd = evalStatValue(out, "CombinedDPS")
						local pct = pctDiff(nd, baseDps)
						local spiritDelta = num(out.SpiritUnreserved) - baseSpirit
						local mps = num(out.ManaPerSecondCost)
						local manaSafe = (mps <= 0) or (baseRecovery <= 0) or (mps <= baseRecovery * 1.15)
						if pct > 8.0 and spiritDelta >= 0 and manaSafe then
							supportUpgrades[#supportUpgrades + 1] = {
								groupIndex = gi,
								groupLabel = resolvedGrpLabel,
								gemId = g.id,
								gemName = stripColorCodes(g.name),
								replaceGemIndex = replaceIdx,
								replaceGemName = replaceName,
								level = lvl,
								dpsPct = pct,
								dpsDiff = nd - baseDps,
							}
						end
					end
				end
			end
			pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
			build.mainSocketGroup = prevMain
			if build.calcsTab.input then build.calcsTab.input.skill_number = prevCalcsGrp end
			pcall(function() build.calcsTab:BuildOutput() end)
			table.sort(supportUpgrades, function(a, b) return a.dpsPct > b.dpsPct end)
			while #supportUpgrades > 3 do table.remove(supportUpgrades) end
		end
		return {
			hints = hints,
			supportUpgrades = supportUpgrades,
		}
	elseif cmd == "export_xml" then
		if not build.calcsTab or not build.calcsTab.mainOutput or build.buildFlag then
			runRecalc()
		end
		local xml = build:SaveDB("code")
		if not xml or xml == "" then error("SaveDB returned empty XML") end
		return { xml = xml }
	elseif cmd == "export_poe2_planner" then
		local tbl = Upgrade.W.plannerTable() or BuildExportPoE2.BuildTable(build, {}, {
			specIndex = build.treeTab.activeSpec,
			skillSetId = build.skillsTab.activeSkillSetId,
			itemSetId = build.itemsTab.activeItemSetId,
		})
		return {
			buildTable = tbl,
			json = dkjson.encode(tbl, { indent = true }),
		}
	elseif cmd == "shutdown" then
		return { bye = true }
	else
		error("Unknown command: " .. tostring(cmd))
	end
end

-- Main NDJSON loop
io.stderr:write(string.format("[pathtune_worker] ready in %d ms (PoB %s)\n", boot_ms, tostring(launch.versionNumber)))
io.stderr:flush()

while true do
	local line = io.stdin:read("*l")
	if not line then break end
	if line ~= "" then
		local req, pos, decodeErr = dkjson.decode(line, 1, nil)
		if not req then
			local resp = dkjson.encode({ id = 0, ok = false, error = "JSON decode error: " .. tostring(decodeErr), calcMs = 0 })
			rpc_out:write(resp .. "\n")
			rpc_out:flush()
		else
			local t0 = os.clock()
			local named, change = pcall(Upgrade.changeName, req.cmd, req.params)
			local ok, result = xpcall(function()
				return dispatch(req.cmd, req.params)
			end, debug.traceback)
			local calcMs = (os.clock() - t0) * 1000
			local payload
			if ok then
				payload = { id = req.id, ok = true, data = result, calcMs = calcMs, change = named and change or nil }
			else
				payload = { id = req.id, ok = false, error = stripColorCodes(tostring(result)), calcMs = calcMs }
			end
			local encoded, encErr = dkjson.encode(payload)
			if not encoded then
				encoded = dkjson.encode({ id = req.id, ok = false, error = "JSON encode error: " .. tostring(encErr), calcMs = calcMs })
			end
			rpc_out:write(encoded .. "\n")
			rpc_out:flush()
			if req.cmd == "shutdown" then break end
		end
	end
end
