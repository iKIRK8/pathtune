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
	"ManaCost", "ManaPerSecondCost", "ManaRegenRecovery", "NetManaRegen",
	"Spirit", "SpiritUnreserved", "Armour", "Evasion", "BlockChance", "Deflection",
	"FireResist", "FireResistOverCap", "FireResistMax",
	"ColdResist", "ColdResistOverCap", "ColdResistMax",
	"LightningResist", "LightningResistOverCap", "LightningResistMax",
	"ChaosResist", "ChaosResistOverCap", "ChaosResistMax",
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
		local maxVal = num(out[elem .. "ResistMax"])
		if maxVal == 0 then maxVal = 75 end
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
			local sockCount = (type(it.sockets) == "table" and #it.sockets) or 0
			local usedRunes = (type(it.runeModLines) == "table" and #it.runeModLines) or 0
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
	if v.FireResistMax == 0 then v.FireResistMax = 75 end
	if v.ColdResistMax == 0 then v.ColdResistMax = 75 end
	if v.LightningResistMax == 0 then v.LightningResistMax = 75 end
	if v.ChaosResistMax == 0 then v.ChaosResistMax = 75 end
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
	local implicitMods = {}
	local explicitMods = {}
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		local list = item[listName]
		if type(list) == "table" then
			for _, m in ipairs(list) do
				if m and m.line then
					local clean = stripColorCodes(m.line)
					mods[#mods + 1] = clean
					if listName == "explicitModLines" then
						explicitMods[#explicitMods + 1] = clean
					else
						implicitMods[#implicitMods + 1] = clean
					end
				end
			end
		end
	end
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
		implicitMods = implicitMods,
		explicitMods = explicitMods,
		quality = num(item.quality),
		sockets = (type(item.sockets) == "table" and #item.sockets) or 0,
		usedRunes = (type(item.runeModLines) == "table" and #item.runeModLines) or 0,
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
	local baseDps = num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)
	local baseEhp = num(baseOut.TotalEHP)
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
					score = -100,
				}
			end
		else
			local okRun, outWithout = pcall(calcFunc, { repSlotName = slotKey, repItem = nil })
			local dpsLossPct = 0
			local ehpLossPct = 0
			if okRun and outWithout then
				local woDps = num(outWithout.CombinedDPS > 0 and outWithout.CombinedDPS or outWithout.TotalDPS)
				local woEhp = num(outWithout.TotalEHP)
				if baseDps > 0 then
					dpsLossPct = math.max(0, ((baseDps - woDps) / baseDps) * 100)
				end
				if baseEhp > 0 then
					ehpLossPct = math.max(0, ((baseEhp - woEhp) / baseEhp) * 100)
				end
			end
			rows[#rows + 1] = {
				slotName = slotKey,
				itemName = stripColorCodes(item.name or item.baseName or ""),
				rarity = item.rarity or "NORMAL",
				empty = false,
				dpsContributionPct = dpsLossPct,
				ehpContributionPct = ehpLossPct,
				score = dpsLossPct + ehpLossPct,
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
					type = n.type or "Normal",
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
			elseif n.type == "Socket" and n.alloc then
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
		local function pickDps(o)
			if not o then return 0 end
			local cd = num(o.CombinedDPS)
			return cd > 0 and cd or num(o.TotalDPS)
		end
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
			local bDps = pickDps(bOut)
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

				local finalDps = pickDps(tOut)
				local finalCost = num(tOut.ManaCost)
				local finalMps = pickManaPerSec(tOut)
				local finalRegen = num(tOut.ManaRegenRecovery)
				adv.dpsGainPct = (bDps > 0 and adv.safeMaxLevel > adv.currentLevel) and pctDiff(finalDps, bDps) or 0
				adv.manaCostAtTarget = finalCost
				adv.manaPerSecAtTarget = finalMps
				if finalRegen > 0 then adv.manaRegen = finalRegen end
				if not adv.manaWarning and adv.safeMaxLevel > adv.currentLevel and finalCost > bManaCost and finalRegen > 0 and finalMps > finalRegen * 1.15 then
					adv.manaWarning = string.format(
						"Mana cost %d -> %d (%.1f/s spend vs %.1f/s regen)",
						math.floor(bManaCost + 0.5),
						math.floor(finalCost + 0.5),
						finalMps,
						finalRegen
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

local function extractSnapshot()
	local spec = build.spec
	local pointsUsed, ascUsed = 0, 0
	if spec and spec.CountAllocNodes then
		pointsUsed, ascUsed = spec:CountAllocNodes()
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
	-- Non-weapon & global explicit PoE 2 trade stat hashes (verified against Data/TradeSiteStats.lua)
	{ id = "explicit.stat_3299347043", label = "+# to maximum Life", test = "+80 to maximum Life", kind = "life", sample = 80, scope = "nonweapon" },
	{ id = "explicit.stat_3489782002", label = "+# to maximum Energy Shield", test = "+60 to maximum Energy Shield", kind = "es", sample = 60, scope = "nonweapon" },
	{ id = "explicit.stat_1050105434", label = "+# to maximum Mana", test = "+60 to maximum Mana", kind = "mana", sample = 60, scope = "nonweapon" },
	{ id = "explicit.stat_3981240776", label = "+# to Spirit", test = "+30 to Spirit", kind = "spirit", sample = 30, scope = "nonweapon" },
	{ id = "explicit.stat_4080418644", label = "+# to Strength", test = "+25 to Strength", kind = "str", sample = 25, scope = "any" },
	{ id = "explicit.stat_3261801346", label = "+# to Dexterity", test = "+25 to Dexterity", kind = "dex", sample = 25, scope = "any" },
	{ id = "explicit.stat_328541901", label = "+# to Intelligence", test = "+25 to Intelligence", kind = "int", sample = 25, scope = "any" },
	{ id = "explicit.stat_3372524247", label = "+#% to Fire Resistance", test = "+30% to Fire Resistance", kind = "fireRes", sample = 30, scope = "nonweapon", resKey = "fire" },
	{ id = "explicit.stat_4220027924", label = "+#% to Cold Resistance", test = "+30% to Cold Resistance", kind = "coldRes", sample = 30, scope = "nonweapon", resKey = "cold" },
	{ id = "explicit.stat_1671376347", label = "+#% to Lightning Resistance", test = "+30% to Lightning Resistance", kind = "lightRes", sample = 30, scope = "nonweapon", resKey = "lightning" },
	{ id = "explicit.stat_2923486259", label = "+#% to Chaos Resistance", test = "+20% to Chaos Resistance", kind = "chaosRes", sample = 20, scope = "nonweapon", resKey = "chaos" },
	{ id = "explicit.stat_809229260", label = "+# to Armour", test = "+150 to Armour", kind = "armour", sample = 150, scope = "nonweapon" },
	{ id = "explicit.stat_2144192055", label = "+# to Evasion Rating", test = "+150 to Evasion Rating", kind = "evasion", sample = 150, scope = "nonweapon" },
	{ id = "explicit.stat_2250533757", label = "#% increased Movement Speed", test = "20% increased Movement Speed", kind = "ms", sample = 20, scope = "boots" },
	{ id = "explicit.stat_681332047", label = "#% increased Attack Speed", test = "12% increased Attack Speed", kind = "as", sample = 12, scope = "any" },
	{ id = "explicit.stat_2891184298", label = "#% increased Cast Speed", test = "12% increased Cast Speed", kind = "cs", sample = 12, scope = "any" },
	{ id = "explicit.stat_2375316951", label = "#% increased Critical Hit Chance", test = "20% increased Critical Hit Chance", kind = "crit", sample = 20, scope = "any" },
	{ id = "explicit.stat_3556824919", label = "#% increased Critical Damage Bonus", test = "25% increased Critical Damage Bonus", kind = "critDmg", sample = 25, scope = "any" },
	{ id = "explicit.stat_2974417149", label = "#% increased Spell Damage", test = "30% increased Spell Damage", kind = "spell", sample = 30, scope = "any" },
	{ id = "explicit.stat_387439868", label = "#% increased Elemental Damage with Attacks", test = "30% increased Elemental Damage with Attacks", kind = "wed", sample = 30, scope = "any" },
	{ id = "explicit.stat_3141070085", label = "#% increased Elemental Damage", test = "25% increased Elemental Damage", kind = "ele", sample = 25, scope = "any" },
	{ id = "explicit.stat_803737631", label = "+# to Accuracy Rating", test = "+150 to Accuracy Rating", kind = "acc", sample = 150, scope = "any" },
	{ id = "explicit.stat_1037193709", label = "Adds # to # Cold Damage", test = "Adds 15 to 25 Cold Damage", kind = "coldDmg", sample = 20, scope = "any" },
	{ id = "explicit.stat_3336890334", label = "Adds # to # Lightning Damage", test = "Adds 5 to 45 Lightning Damage", kind = "lightDmg", sample = 25, scope = "any" },
	{ id = "explicit.stat_709508406", label = "Adds # to # Fire Damage", test = "Adds 15 to 25 Fire Damage", kind = "fireDmg", sample = 20, scope = "any" },
	{ id = "explicit.stat_674553446", label = "Adds # to # Chaos Damage to Attacks", test = "Adds 10 to 20 Chaos Damage to Attacks", kind = "chaosDmg", sample = 15, scope = "any" },
	-- Martial & Caster weapon-specific local/skill probes
	{ id = "explicit.stat_1509134228", label = "#% increased Physical Damage", test = "100% increased Physical Damage", kind = "physLocal", sample = 100, scope = "weapon" },
	{ id = "explicit.stat_1940865751", label = "Adds # to # Physical Damage", test = "Adds 25 to 45 Physical Damage", kind = "physFlat", sample = 35, scope = "weapon" },
	{ id = "explicit.stat_9187492", label = "+# to Level of all Melee Skills", test = "+2 to Level of all Melee Skills", kind = "lvlMelee", sample = 2, scope = "weapon" },
	{ id = "explicit.stat_1202301673", label = "+# to Level of all Projectile Skills", test = "+2 to Level of all Projectile Skills", kind = "lvlProj", sample = 2, scope = "weapon" },
	{ id = "explicit.stat_124131830", label = "+# to Level of all Spell Skills", test = "+2 to Level of all Spell Skills", kind = "lvlSpell", sample = 2, scope = "weapon" },
	{ id = "explicit.stat_3035140377", label = "+# to Level of all Attack Skills", test = "+2 to Level of all Attack Skills", kind = "lvlAtk", sample = 2, scope = "weapon" },
	{ id = "explicit.stat_2162097452", label = "+# to Level of all Minion Skills", test = "+2 to Level of all Minion Skills", kind = "lvlMin", sample = 2, scope = "weapon" },
}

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

local function newGemInstance(gemData, level, quality)
	local ge = gemData.grantedEffect
	local maxLvl = (ge and ge.levels and #ge.levels) or 20
	local lvl = math.max(1, math.min(maxLvl, math.floor(tonumber(level) or (gemData.defaultLevel or 18))))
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
	local bestName, bestLvl = nil, -1
	for bname, binfo in pairs(data.itemBases) do
		if type(binfo) == "table" and binfo.type == targetType and not binfo.hidden then
			local reqLvl = (binfo.req and tonumber(binfo.req.level)) or 0
			if reqLvl > bestLvl then
				bestLvl = reqLvl
				bestName = bname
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
		for _, alt in ipairs({ "Weapon 1", "Weapon 1 Swap", "Weapon 1 Set 3" }) do
			local sc = build.itemsTab.slots and build.itemsTab.slots[alt]
			local it = sc and num(sc.selItemId) > 0 and build.itemsTab.items[sc.selItemId] or nil
			if it and it.baseName and it.baseName ~= "" then
				return it.baseName
			end
		end
		local gi = math.floor(tonumber(build.mainSocketGroup or 1))
		local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
		local as = grp and findActiveSkillForGroup(grp) or nil
		local ge = as and as.activeEffect and as.activeEffect.grantedEffect or nil
		if ge and type(ge.weaponTypes) == "table" then
			for wType, ok in pairs(ge.weaponTypes) do
				if ok and wType ~= "None" then
					local found = findFirstBaseOfType(wType)
					if found then return found end
				end
			end
		elseif ge and ge.skillTypes and data and data.skillTypes and data.skillTypes.Spell and ge.skillTypes[data.skillTypes.Spell] then
			local wand = findFirstBaseOfType("Wand") or findFirstBaseOfType("Staff")
			if wand then return wand end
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
		elseif mType == "Wand" or mType == "Sceptre" then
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

-- Parses full PoE 2 Ctrl+C / Alt+Ctrl+C / PoB item blocks OR bare stat lines copied off pathofexile.com/trade2
local function parseOrWrapItemText(rawText, slotName)
	local okDirect, directItem = pcall(function() return new("Item"):Item(rawText) end)
	if okDirect and directItem and directItem.base then
		return directItem, (directItem.raw or rawText), false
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
	for idx, ln in ipairs(rawLines) do
		if itemBases[ln] then
			detectedBase = ln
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

	return wrappedItem, wrappedText, true
end

-- Computes side-by-side slot comparison metadata: currently equipped item summary + unmet requirement warnings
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
	local curDps = num(out.CombinedDPS) > 0 and num(out.CombinedDPS) or num(out.TotalDPS)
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
					local d = num(pOut.CombinedDPS) > 0 and num(pOut.CombinedDPS) or num(pOut.TotalDPS)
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

-- Command dispatcher
local function dispatch(cmd, params)
	params = params or {}
	if cmd == "ping" then
		return {
			version = "1.4.0",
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
		if build.spec and build.spec.SelectClass and cid ~= num(build.spec.curClassId) then
			pcall(function() build.spec:SelectClass(cid) end)
		end
		runRecalc()
		return extractSnapshot()
	elseif cmd == "set_character" then
		if params.name ~= nil and tostring(params.name) ~= "" then
			build.buildName = tostring(params.name)
		end
		if params.level ~= nil then
			local lvl = math.max(1, math.min(100, math.floor(tonumber(params.level) or 1)))
			build.characterLevel = lvl
			build.characterLevelAutoMode = false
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
			error("missing xml parameter")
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

			if charData.class and build.latestTree and build.latestTree.internalAscendNameMap and build.latestTree.internalAscendNameMap[charData.class] then
				charData.class = build.latestTree.internalAscendNameMap[charData.class].ascendClass.name
			end

			build.importTab:ImportPassiveTreeAndJewels(charData)
			build.calcsTab:BuildOutput()
			build.importTab:ImportItemsAndSkills(charData)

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
		if syncTree then
			local prevClrJ = ctrls.charImportTreeClearJewels and ctrls.charImportTreeClearJewels.state
			if ctrls.charImportTreeClearJewels then ctrls.charImportTreeClearJewels.state = syncJewels end
			build.importTab:ImportPassiveTreeAndJewels(charData)
			if ctrls.charImportTreeClearJewels and prevClrJ ~= nil then ctrls.charImportTreeClearJewels.state = prevClrJ end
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
			build.itemsTab:PopulateSlots()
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
		local item, normalizedRaw, wasWrapped = parseOrWrapItemText(rawText, params.slotName)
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
			rawText = normalizedRaw,
			equippedItem = equippedItem,
			reqWarnings = reqWarnings,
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
			if build.mainSocketGroup > #groups then build.mainSocketGroup = math.max(1, #groups) end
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
			grp.gemList[mi] = newGemInstance(gd, params.level or prev.level, params.quality or prev.quality)
			build.skillsTab:ProcessSocketGroup(grp)
			build.skillsTab:AddUndoState()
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
		local limit = math.max(10, math.min(60, math.floor(tonumber(params.limit) or 35)))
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
		local baseDps = num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)
		local baseEhp = num(baseOut.TotalEHP)
		local baseSpiritUnres = num(baseOut.SpiritUnreserved)

		local candidates = {}
		local activeSkill = (mode == "support") and findActiveSkillForGroup(grp) or nil
		for _, g in pairs(data.gems or {}) do
			local ge = g.grantedEffect
			if ge and g.name then
				local isSup = (ge.support == true)
				if (mode == "support" and isSup) or (mode == "active" and not isSup) then
					if search == "" or g.name:lower():find(search, 1, true) then
						local compatible = true
						if mode == "support" and activeSkill and calcLib and calcLib.canGrantedEffectSupportActiveSkill then
							local okSup, resSup = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, activeSkill)
							compatible = (okSup and resSup == true)
						end
						if compatible then
							candidates[#candidates + 1] = g
						end
					end
				end
			end
		end
		table.sort(candidates, function(a, b) return a.name < b.name end)

		local results = {}
		if mode == "support" and activeSkill then
			-- Rank up to 35 compatible supports via real PoB 2 buildOutput without mutating saved state
			local prevMain = build.mainSocketGroup
			local prevCalcsGrp = build.calcsTab.input.skill_number
			local evalCap = math.min(#candidates, search == "" and 35 or 40)
			local function pickDps(o)
				if not o then return 0 end
				local cd = num(o.CombinedDPS)
				return cd > 0 and cd or num(o.TotalDPS)
			end
			build.mainSocketGroup = gi
			build.calcsTab.input.skill_number = gi
			local okBase, baseEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
			local curGrpOut = (okBase and baseEnv and baseEnv.player and baseEnv.player.output) or nil
			local gBaseDps = curGrpOut and pickDps(curGrpOut) or baseDps
			local gBaseEhp = curGrpOut and num(curGrpOut.TotalEHP) or baseEhp
			local gBaseSpirit = curGrpOut and num(curGrpOut.SpiritUnreserved) or baseSpiritUnres
			local origLen = #grp.gemList
			for i = 1, evalCap do
				local g = candidates[i]
				local already = existingNames[g.name:lower()]
				local tempGem = newGemInstance(g, params.level or 18, params.quality or 20)
				grp.gemList[origLen + 1] = tempGem
				pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
				local okRun, runEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
				local out = (okRun and runEnv and runEnv.player and runEnv.player.output) or nil
				grp.gemList[origLen + 1] = nil
				local dpsDiff, dpsPct, ehpDiff, spiritDiff = 0, 0, 0, 0
				if out then
					local nd = pickDps(out)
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
					dpsDiff = dpsDiff,
					dpsPct = dpsPct,
					ehpDiff = ehpDiff,
					spiritDelta = spiritDiff,
					alreadyIn = already or "",
					rank = 0,
				}
			end
			pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
			build.mainSocketGroup = prevMain
			build.calcsTab.input.skill_number = prevCalcsGrp
			table.sort(results, function(a, b)
				if math.abs(a.dpsPct - b.dpsPct) > 0.01 then return a.dpsPct > b.dpsPct end
				return a.name < b.name
			end)
		else
			for i = 1, math.min(#candidates, limit) do
				local g = candidates[i]
				local lvlData = g.grantedEffect and g.grantedEffect.levels and (g.grantedEffect.levels[18] or g.grantedEffect.levels[1])
				local spirit = lvlData and num(lvlData.spiritReservationFlat) or 0
				results[#results + 1] = {
					gemId = g.id,
					name = stripColorCodes(g.name),
					isSupport = (g.grantedEffect and g.grantedEffect.support == true) or false,
					dpsDiff = 0,
					dpsPct = 0,
					ehpDiff = 0,
					spiritDelta = -spirit,
					alreadyIn = existingNames[g.name:lower()] or "",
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
			totalCompatible = #candidates,
			gems = out,
		}
	elseif cmd == "search_uniques_ranked" then
		local search = tostring(params.search or ""):lower()
		local slotFilter = tostring(params.slotName or "")
		local rollPct = math.max(0, math.min(100, tonumber(params.rollPct) or 50))
		local limit = math.max(5, math.min(25, math.floor(tonumber(params.limit) or 20)))
		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
		baseOut = baseOut or build.calcsTab.mainOutput or {}
		local baseDps = num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)
		local baseEhp = num(baseOut.TotalEHP)

		local matches = {}
		for cat, list in pairs(data.uniques or {}) do
			if type(list) == "table" and cat ~= "generated" then
				for _, rawEntry in ipairs(list) do
					if type(rawEntry) == "string" and rawEntry ~= "" then
						local lowerRaw = rawEntry:lower()
						if search == "" or lowerRaw:find(search, 1, true) then
							local rawLines = {}
							for line in rawEntry:gmatch("[^\r\n]+") do
								rawLines[#rawLines + 1] = line
							end
							if #rawLines >= 2 then
								local uName = stripColorCodes(rawLines[1])
								local uBase = stripColorCodes(rawLines[2])
								local builtLines = { "Rarity: UNIQUE", uName, uBase }
								for li = 3, #rawLines do
									local ln = rawLines[li]
									if ln:find("^Implicits:") or ln:find("^Variant:") or ln:find("^Selected Variant:") then
										if ln:find("^Implicits:") then builtLines[#builtLines + 1] = ln end
									else
										local clean = interpolateModRanges(ln, rollPct)
										if clean ~= "" then builtLines[#builtLines + 1] = clean end
									end
								end
								local okItem, parsed = pcall(function() return new("Item"):Item(table.concat(builtLines, "\n")) end)
								if okItem and parsed and parsed.base then
									local pSlot = ""
									pcall(function() pSlot = parsed:GetPrimarySlot() or "" end)
									if slotFilter == "" or slotFilter == "Any" or matchesSlotType(parsed.base.type or "", slotFilter) then
										local targetSlot = resolveTargetSlotForFilter(slotFilter, parsed.base.type or "", pSlot, weaponSet)
										matches[#matches + 1] = {
											item = parsed,
											raw = table.concat(builtLines, "\n"),
											targetSlot = targetSlot,
											cat = cat,
										}
									end
								end
							end
						end
					end
					if #matches >= 80 then break end
				end
			end
			if #matches >= 80 then break end
		end

		local ranked = {}
		local evalCap = math.min(#matches, limit)
		for i = 1, evalCap do
			local m = matches[i]
			local summary = itemSummary(m.item)
			local dpsDiff, dpsPct, ehpDiff, ehpPct = 0, 0, 0, 0
			if build.itemsTab.slots[m.targetSlot] then
				local okRun, out = pcall(calcFunc, { repSlotName = m.targetSlot, repItem = m.item })
				if okRun and out then
					local nd = num(out.CombinedDPS > 0 and out.CombinedDPS or out.TotalDPS)
					local ne = num(out.TotalEHP)
					dpsDiff = nd - baseDps
					dpsPct = pctDiff(nd, baseDps)
					ehpDiff = ne - baseEhp
					ehpPct = pctDiff(ne, baseEhp)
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
				dpsDiff = dpsDiff,
				dpsPct = dpsPct,
				ehpDiff = ehpDiff,
				ehpPct = ehpPct,
			}
		end
		table.sort(ranked, function(a, b)
			if math.abs(a.dpsPct - b.dpsPct) > 0.05 then return a.dpsPct > b.dpsPct end
			return a.ehpPct > b.ehpPct
		end)
		return {
			totalScanned = #matches,
			rollPct = rollPct,
			uniques = ranked,
		}
	elseif cmd == "crafter_catalog" then
		local slotName = tostring(params.slotName or "Ring 1")
		local rankAnoints = (params.rankAnoints == true)
		local bases = {}
		for _, bv in pairs(data.itemBases or {}) do
			if type(bv) == "table" and bv.name and matchesSlotType(bv.type or "", slotName) then
				bases[#bases + 1] = {
					name = stripColorCodes(bv.name),
					type = bv.type or "",
					subType = bv.subType or "",
					reqLevel = bv.req and num(bv.req.level) or 1,
					socketLimit = num(bv.socketLimit),
					implicit = bv.implicit and stripColorCodes(bv.implicit) or "",
				}
			end
		end
		table.sort(bases, function(a, b)
			if a.reqLevel ~= b.reqLevel then return a.reqLevel > b.reqLevel end
			return a.name < b.name
		end)
		local trimmedBases = {}
		for i = 1, math.min(#bases, 60) do trimmedBases[#trimmedBases + 1] = bases[i] end

		local poolName = "Item"
		if slotName:find("^Jewel") then poolName = "Jewel"
		elseif slotName:find("^Flask") then poolName = "Flask"
		elseif slotName:find("^Charm") then poolName = "Charm" end

		local prefixes, suffixes = {}, {}
		local pGroups, sGroups = {}, {}
		local pool = data.itemMods and data.itemMods[poolName] or {}
		local modSearch = tostring(params.modSearch or ""):lower()
		for id, m in pairs(pool) do
			if type(m) == "table" and m[1] and (m.type == "Prefix" or m.type == "Suffix") then
				local clean = interpolateModRanges(m[1], 100)
				local rawLine = stripColorCodes(tostring(m[1]))
				if modSearch == "" or clean:lower():find(modSearch, 1, true) or tostring(m.affix or ""):lower():find(modSearch, 1, true) then
					local grp = tostring(m.group or id)
					local targetMap = (m.type == "Prefix") and pGroups or sGroups
					local targetList = (m.type == "Prefix") and prefixes or suffixes
					-- Pick highest-tier representative per mod group (or keep top 60 distinct groups)
					local cur = targetMap[grp]
					local lvl = num(m.level)
					if not cur or lvl > cur.level then
						if cur then
							cur.id = id
							cur.affix = stripColorCodes(m.affix or "")
							cur.level = lvl
							cur.line = rawLine
							cur.preview = clean
						elseif #targetList < 90 then
							local entry = {
								id = id,
								group = grp,
								affix = stripColorCodes(m.affix or ""),
								type = m.type,
								level = lvl,
								line = rawLine,
								preview = clean,
							}
							targetMap[grp] = entry
							targetList[#targetList + 1] = entry
						end
					end
				end
			end
		end
		table.sort(prefixes, function(a, b) return a.preview < b.preview end)
		table.sort(suffixes, function(a, b) return a.preview < b.preview end)

		local weaponSet = (build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet) or 1
		local sampleType = trimmedBases[1] and trimmedBases[1].type or ""
		local resolvedCrafterSlot = resolveTargetSlotForFilter(slotName, sampleType, "", weaponSet)
		local runeSlotKey = SLOT_TO_RUNE_TYPE[slotName] or SLOT_TO_RUNE_TYPE[resolvedCrafterSlot] or "armour"
		if SHIELD_TYPES[slotName] or SHIELD_TYPES[sampleType] then
			runeSlotKey = "shield"
		end
		local runes = {}
		for rName, rData in pairs(data.itemMods and data.itemMods.Runes or {}) do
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
		table.sort(runes, function(a, b) return a.name < b.name end)
		local trimmedRunes = {}
		for i = 1, math.min(#runes, 50) do trimmedRunes[#trimmedRunes + 1] = runes[i] end

		local corruptions = {}
		for cId, cData in pairs(data.itemMods and data.itemMods.Corruption or {}) do
			if type(cData) == "table" and cData[1] then
				corruptions[#corruptions + 1] = {
					id = cId,
					line = stripColorCodes(tostring(cData[1])),
				}
				if #corruptions >= 35 then break end
			end
		end
		table.sort(corruptions, function(a, b) return a.line < b.line end)

		local anoints = {}
		if slotName == "Amulet" and build.spec and build.spec.nodes then
			local calcFunc, baseOut = nil, nil
			local baseDps, baseEhp = 0, 0
			if rankAnoints then
				calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
				baseOut = baseOut or build.calcsTab.mainOutput or {}
				baseDps = num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)
				baseEhp = num(baseOut.TotalEHP)
			end
			local count = 0
			for nid, n in pairs(build.spec.nodes) do
				if type(nid) == "number" and n.type == "Notable" and (not n.ascendancyName or n.ascendancyName == "") and n.dn and n.dn ~= "" then
					if not n.alloc then
						local sdParts = {}
						for _, sl in ipairs(n.sd or {}) do sdParts[#sdParts + 1] = stripColorCodes(sl) end
						local dpsPct, ehpPct = 0, 0
						if rankAnoints and calcFunc and count < 75 then
							count = count + 1
							local okRun, out = pcall(calcFunc, { addNodes = { [n] = true } })
							if okRun and out then
								local nd = num(out.CombinedDPS > 0 and out.CombinedDPS or out.TotalDPS)
								local ne = num(out.TotalEHP)
								dpsPct = pctDiff(nd, baseDps)
								ehpPct = pctDiff(ne, baseEhp)
							end
						end
						anoints[#anoints + 1] = {
							nodeId = nid,
							name = stripColorCodes(n.dn),
							stats = table.concat(sdParts, "; "),
							dpsPct = dpsPct,
							ehpPct = ehpPct,
						}
					end
				end
			end
			if rankAnoints then
				table.sort(anoints, function(a, b) return a.dpsPct > b.dpsPct end)
			else
				table.sort(anoints, function(a, b) return a.name < b.name end)
			end
			local topAnoints = {}
			for i = 1, math.min(#anoints, 50) do topAnoints[#topAnoints + 1] = anoints[i] end
			anoints = topAnoints
		end

		return {
			slotName = slotName,
			resolvedSlot = resolvedCrafterSlot,
			bases = trimmedBases,
			prefixes = prefixes,
			suffixes = suffixes,
			runes = trimmedRunes,
			corruptions = corruptions,
			anoints = anoints,
		}
	elseif cmd == "crafter_build_item" then
		local action = tostring(params.action or "preview") -- preview | equip | bench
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
		local env = build.calcsTab.calcs.buildOutput(build, "CALCS")
		local out = (env and env.player and env.player.output) or build.calcsTab.mainOutput or {}
		local v = extractVitals(out)
		-- Build exact mitigation curve parameters matching Modules/BreakdownGraph.lua:10-25
		local armourVal = num(out.Armour)
		local baseDR = num(out.BasePhysicalDamageReduction)
		local maxDR = num(data.misc and data.misc.PhysicalDamageReductionCap or 90)
		local overwhelm = num(out.EnemyPhysicalOverwhelm)
		local evasionVal = num(out.Evasion)
		local deflectionVal = num(out.Deflection)
		local evadeCap = num(data.misc and data.misc.EvadeChanceCap or 95)
		local deflCap = num(data.misc and data.misc.DeflectionChanceCap or 75)
		local cfgAcc = num(out.EnemyAccuracy or (env and env.enemy and env.enemy.output and env.enemy.output.Accuracy) or 1200)
		if cfgAcc <= 0 then cfgAcc = 1200 end
		local hitRef = math.max(500, math.floor(num(out.EnemyPhysicalDamage or 1500)))
		return {
			vitals = v,
			sections = {
				{
					title = "Offence",
					rows = {
						{ stat = "CombinedDPS", label = "Combined DPS", value = v.CombinedDPS, fmt = "num" },
						{ stat = "TotalDPS", label = "Hit DPS", value = v.TotalDPS, fmt = "num" },
						{ stat = "FullDPS", label = "Full Combo DPS", value = v.FullDPS, fmt = "num" },
						{ stat = "AverageDamage", label = "Average Hit", value = v.AverageDamage, fmt = "num" },
						{ stat = "Speed", label = "Attack / Cast Rate", value = v.Speed, fmt = "dec2" },
						{ stat = "CritChance", label = "Crit Chance", value = v.CritChance, fmt = "pct" },
						{ stat = "CritMultiplier", label = "Crit Damage Bonus", value = v.CritMultiplier, fmt = "pct" },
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
						{ stat = "Deflection", label = "Deflection Rating", value = v.Deflection, fmt = "num" },
					},
				},
				{
					title = "Resistances",
					rows = {
						{ stat = "FireResist", label = "Fire Resistance", value = v.FireResist, fmt = "pct" },
						{ stat = "ColdResist", label = "Cold Resistance", value = v.ColdResist, fmt = "pct" },
						{ stat = "LightningResist", label = "Lightning Resistance", value = v.LightningResist, fmt = "pct" },
						{ stat = "ChaosResist", label = "Chaos Resistance", value = v.ChaosResist, fmt = "pct" },
					},
				},
				{
					title = "Max Hit Taken",
					rows = {
						{ stat = "PhysicalMaximumHitTaken", label = "Physical Max Hit", value = v.PhysicalMaximumHitTaken, fmt = "num" },
						{ stat = "FireMaximumHitTaken", label = "Fire Max Hit", value = v.FireMaximumHitTaken, fmt = "num" },
						{ stat = "ColdMaximumHitTaken", label = "Cold Max Hit", value = v.ColdMaximumHitTaken, fmt = "num" },
						{ stat = "LightningMaximumHitTaken", label = "Lightning Max Hit", value = v.LightningMaximumHitTaken, fmt = "num" },
						{ stat = "ChaosMaximumHitTaken", label = "Chaos Max Hit", value = v.ChaosMaximumHitTaken, fmt = "num" },
					},
				},
				{
					title = "Attributes & Utility",
					rows = {
						{ stat = "Str", label = "Strength", value = v.Str, fmt = "num" },
						{ stat = "Dex", label = "Dexterity", value = v.Dex, fmt = "num" },
						{ stat = "Int", label = "Intelligence", value = v.Int, fmt = "num" },
						{ stat = "MovementSpeedMod", label = "Movement Speed Mod", value = v.MovementSpeedMod * 100, fmt = "pct" },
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
		local env = build.calcsTab.calcs.buildOutput(build, "CALCS")
		local out = (env and env.player and env.player.output) or {}
		local lookupKey = stat
		if stat == "CombinedDPS" and (not env or not env.player or not env.player.breakdown or not env.player.breakdown[stat]) then
			lookupKey = "TotalDPS"
		end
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
			value = num(out[stat] or out[lookupKey]),
			formulaLines = formulaLines,
			sources = sources,
		}
	elseif cmd == "trade_generate_query" or cmd == "trade_buy_similar" then
		local slotName = tostring(params.slotName or "Ring 1")
		local league = tostring(params.league or (lastImportedLeague ~= "" and lastImportedLeague or "Standard"))
		if league:gsub("%s+", "") == "" then league = "Standard" end
		local mode = tostring(params.mode or "dps") -- dps | ehp | balanced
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
				mode = "similar",
				category = categoryStr,
				status = statusOpt,
				url = url,
				queryJson = jsonStr,
				weights = matchedRows,
			}
		end

		-- Weighted upgrade finder (marginal probes against a neutral blank base item)
		local calcFunc, liveOut = build.calcsTab:GetMiscCalculator()
		liveOut = liveOut or build.calcsTab.mainOutput or {}
		local resistState = extractResistState(liveOut)
		local baseItemText = makeTradeBaseText(slotName)
		local rawBlank = "Rarity: RARE\nBaseline\n" .. baseItemText .. "\nImplicits: 0"
		local okBlank, blankItem = pcall(function() return new("Item"):Item(rawBlank) end)
		local probeRefItem = curItem or (okBlank and blankItem) or nil
		local curType = (probeRefItem and probeRefItem.base and probeRefItem.base.type) or (probeRefItem and probeRefItem.type) or ""
		if not curItem and probeRefItem and okTH and tradeHelpers and tradeHelpers.getTradeCategory then
			local okCat2, cat2 = pcall(tradeHelpers.getTradeCategory, slotName, probeRefItem)
			if okCat2 and type(cat2) == "string" and cat2 ~= "" then
				categoryStr = cat2
			end
		end
		local isOffhandOnly = OFFHAND_ONLY_TYPES[curType] == true
		local isWeaponSlot = (slotName:find("^Weapon") ~= nil) and not isOffhandOnly
		local isBoots = (slotName == "Boots")

		-- Map inactive weapon-set slots (e.g. Weapon 1 Set 3 while Set I is active) to the active weapon-set hand so probes reflect real active-skill scaling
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
		local baseDps = num(baselineOut.CombinedDPS > 0 and baselineOut.CombinedDPS or baselineOut.TotalDPS)
		local baseEhp = num(baselineOut.TotalEHP)

		local statsOut = {}
		if evalSlotCtrl then
			for _, spec in ipairs(TRADE_STAT_SPECS) do
				local skip = false
				if spec.resKey and resistState[spec.resKey] and (resistState[spec.resKey].locked or resistState[spec.resKey].ignored) then
					skip = true
				elseif spec.scope == "weapon" and not isWeaponSlot then
					skip = true
				elseif spec.scope == "nonweapon" and isWeaponSlot then
					skip = true
				elseif spec.scope == "boots" and not isBoots then
					skip = true
				end
				if not skip then
					local rawProbe = "Rarity: RARE\nProbe\n" .. baseItemText .. "\nImplicits: 0\n" .. spec.test
					local okP, probeItem = pcall(function() return new("Item"):Item(rawProbe) end)
					if okP and probeItem and probeItem.base then
						local okCalc, outWith = pcall(calcFunc, { repSlotName = evalSlotName, repItem = probeItem })
						if okCalc and outWith then
							local dDps = pctDiff(num(outWith.CombinedDPS > 0 and outWith.CombinedDPS or outWith.TotalDPS), baseDps)
							local dEhp = pctDiff(num(outWith.TotalEHP), baseEhp)
							local score
							if mode == "ehp" then
								score = dEhp * 1.0 + dDps * 0.15
							elseif mode == "balanced" then
								score = dDps * 0.65 + dEhp * 0.65
							else
								score = dDps * 1.0 + dEhp * 0.2
							end
							local perUnit = score / math.max(1, spec.sample)
							if perUnit > 0.0005 then
								local w = math.floor(perUnit * 10000 + 0.5) / 1000
								statsOut[#statsOut + 1] = {
									id = spec.id,
									label = spec.label,
									weight = w,
									dpsPct = dDps,
									ehpPct = dEhp,
								}
							end
						end
					end
				end
			end
		end
		table.sort(statsOut, function(a, b) return a.weight > b.weight end)
		local topWeights = {}
		local topStats = {}
		for i = 1, math.min(#statsOut, 10) do
			topStats[#topStats + 1] = statsOut[i]
			topWeights[#topWeights + 1] = { id = statsOut[i].id, value = { weight = statsOut[i].weight } }
		end

		local filters = {
			type_filters = {
				filters = {
					category = { option = categoryStr },
					rarity = { option = "nonunique" },
				},
			},
		}
		if maxPrice and maxPrice > 0 then
			filters.trade_filters = { filters = { price = { option = currency, max = maxPrice } } }
		end
		local queryTable = {
			status = { option = statusOpt },
			stats = {
				{
					type = "weight",
					filters = topWeights,
					value = { min = 0.01 },
				},
			},
			filters = filters,
		}
		local jsonStr, url = encodeTradeQuery(queryTable)
		return {
			slotName = slotName,
			league = league,
			mode = mode,
			category = categoryStr,
			status = statusOpt,
			url = url,
			queryJson = jsonStr,
			weights = topStats,
		}
	elseif cmd == "party_action" then
		local op = tostring(params.op or "get")
		if op == "get" then
			return extractPartyState()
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
			return { party = extractPartyState(), snapshot = extractSnapshot() }
		elseif op == "set" then
			local cur = extractPartyState()
			for _, k in ipairs({ "partyMemberStats", "auras", "curses", "warcries", "links", "enemyCond", "enemyMods", "appendNotReplace" }) do
				if params[k] ~= nil then cur[k] = params[k] end
			end
			applyPartyState(cur)
			runRecalc()
			return { party = extractPartyState(), snapshot = extractSnapshot() }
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
			local function pickStat(out)
				if stat == "TotalEHP" then return num(out.TotalEHP)
				elseif stat == "Life" then return num(out.Life)
				else return num(out.CombinedDPS > 0 and out.CombinedDPS or out.TotalDPS) end
			end
			if stat == "CombinedDPS" and pickStat(build.calcsTab and build.calcsTab.mainOutput or {}) <= 0 then
				autoSelectBestMainSkill()
			end
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			baseOut = baseOut or build.calcsTab.mainOutput or {}
			local baseVal = pickStat(baseOut)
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
			-- Cap evaluations at 160 closest notables so heatmap stays sub-second while covering wider clusters
			table.sort(candidates, function(a, b) return #a.path < #b.path end)
			local results = {}
			local maxPerPt = 0
			local maxEval = math.min(#candidates, 160)
			for i = 1, maxEval do
				local n = candidates[i]
				local add = {}
				local pathIds = {}
				for _, pn in ipairs(n.path) do
					add[pn] = true
					pathIds[#pathIds + 1] = pn.id
				end
				local okRun, newOut = pcall(calcFunc, { addNodes = add })
				if okRun and newOut then
					local newVal = pickStat(newOut)
					local diff = newVal - baseVal
					local pct = pctDiff(newVal, baseVal)
					local pts = #n.path
					local perPt = pct / math.max(1, pts)
					if perPt > maxPerPt then maxPerPt = perPt end
					if diff > 0.01 then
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
							dpsPct = pctDiff(num(newOut.CombinedDPS > 0 and newOut.CombinedDPS or newOut.TotalDPS), num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)),
							ehpPct = pctDiff(num(newOut.TotalEHP), num(baseOut.TotalEHP)),
						}
					end
				end
			end
			table.sort(results, function(a, b) return a.perPointPct > b.perPointPct end)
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
				if stat == "CombinedDPS" and baseVal <= 0 then
					emptyReason = "Your active Main Skill currently deals 0 DPS. Pick a damaging skill in the top Main Skill selector (or add an active attack/spell gem) to rank DPS passives."
				else
					emptyReason = string.format("No notables within %d passive points increase this stat. Try widening the reach to 8 pts or allocating toward a cluster first.", maxDepth)
				end
			end
			return {
				stat = stat,
				maxDepth = maxDepth,
				evaluated = maxEval,
				baseValue = baseVal,
				emptyReason = emptyReason,
				top = top,
				scores = scores,
			}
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
				for _, dn in ipairs(node.depends or { node }) do
					rem[dn] = true
					deltaList[#deltaList + 1] = dn.id
				end
				override = { remNodes = rem }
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
				action = isAlloc and "refund" or "allocate",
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
				build.spec:DeallocNode(node)
			else
				build.spec:AllocNode(node)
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
			local baseDps = num(baseOut.CombinedDPS > 0 and baseOut.CombinedDPS or baseOut.TotalDPS)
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
							local nd = num(newOut.CombinedDPS > 0 and newOut.CombinedDPS or newOut.TotalDPS)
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
	elseif cmd == "coach_analyze" then
		local mainOut = build.calcsTab and build.calcsTab.mainOutput or {}
		local rs = extractResistState(mainOut)
		local hints = extractCoachHints(mainOut, rs)
		local supportUpgrades = {}
		local gi = math.floor(tonumber(build.mainSocketGroup or 1))
		local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[gi]
		local activeSkill = grp and findActiveSkillForGroup(grp) or nil
		local baseDps = num(mainOut.CombinedDPS > 0 and mainOut.CombinedDPS or mainOut.TotalDPS)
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
			local candidates = {}
			for _, g in pairs(data.gems or {}) do
				local ge = g.grantedEffect
				if ge and ge.support == true and g.name and not existingNames[g.name:lower()] then
					local okSup, resSup = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, activeSkill)
					if okSup and resSup == true then
						candidates[#candidates + 1] = g
					end
				end
			end
			table.sort(candidates, function(a, b) return a.name < b.name end)
			local prevMain = build.mainSocketGroup
			local prevCalcsGrp = build.calcsTab.input and build.calcsTab.input.skill_number or prevMain
			local origLen = #grp.gemList
			local evalCap = math.min(#candidates, 30)
			for i = 1, evalCap do
				local g = candidates[i]
				local lvl = math.min((g.grantedEffect.levels and #g.grantedEffect.levels) or 18, math.max(1, math.floor(num(build.characterLevel or 18) / 4)))
				if lvl < 1 then lvl = 1 end
				local ld = g.grantedEffect.levels and g.grantedEffect.levels[lvl]
				local reqLvl = ld and num(ld.levelRequirement) or 1
				local rStr = (g.reqStr and g.reqStr > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqStr, true) or 0
				local rDex = (g.reqDex and g.reqDex > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqDex, true) or 0
				local rInt = (g.reqInt and g.reqInt > 0 and calcLib and calcLib.getGemStatRequirement) and calcLib.getGemStatRequirement(reqLvl, g.reqInt, true) or 0
				if rStr <= curStr and rDex <= curDex and rInt <= curInt then
					local tempGem = newGemInstance(g, lvl, 0)
					grp.gemList[origLen + 1] = tempGem
					pcall(function() build.skillsTab:ProcessSocketGroup(grp) end)
					build.mainSocketGroup = gi
					if build.calcsTab.input then build.calcsTab.input.skill_number = gi end
					local okRun, runEnv = pcall(function() return build.calcsTab.calcs.buildOutput(build, "MAIN") end)
					local out = (okRun and runEnv and runEnv.player and runEnv.player.output) or nil
					grp.gemList[origLen + 1] = nil
					if out then
						local nd = num(out.CombinedDPS > 0 and out.CombinedDPS or out.TotalDPS)
						local pct = pctDiff(nd, baseDps)
						local spiritDelta = num(out.SpiritUnreserved) - baseSpirit
						local mps = num(out.ManaPerSecondCost)
						local manaSafe = (mps <= 0) or (mps <= baseRegen * 1.15)
						if pct > 8.0 and spiritDelta >= 0 and manaSafe then
							supportUpgrades[#supportUpgrades + 1] = {
								groupIndex = gi,
								groupLabel = stripColorCodes(grp.label or grp.displayName or ("Skill #" .. gi)),
								gemId = g.id,
								gemName = stripColorCodes(g.name),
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
		local tbl = BuildExportPoE2.BuildTable(build, {}, {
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
			local ok, result = xpcall(function()
				return dispatch(req.cmd, req.params)
			end, debug.traceback)
			local calcMs = (os.clock() - t0) * 1000
			local payload
			if ok then
				payload = { id = req.id, ok = true, data = result, calcMs = calcMs }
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
