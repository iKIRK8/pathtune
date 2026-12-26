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
	"CombinedDPS", "TotalDPS", "AverageDamage", "Speed", "CritChance", "CritMultiplier", "HitChance",
	"TotalEHP", "Life", "LifeUnreserved", "EnergyShield", "Mana", "ManaUnreserved",
	"Spirit", "SpiritUnreserved", "Armour", "Evasion", "BlockChance",
	"FireResist", "FireResistOverCap", "ColdResist", "ColdResistOverCap",
	"LightningResist", "LightningResistOverCap", "ChaosResist", "ChaosResistOverCap",
	"PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken",
	"LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"Str", "Dex", "Int", "MovementSpeedMod",
}

local function extractVitals(out)
	out = out or {}
	local v = {}
	for _, k in ipairs(VITAL_KEYS) do
		v[k] = num(out[k])
	end
	return v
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
	for _, listName in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		local list = item[listName]
		if type(list) == "table" then
			for _, m in ipairs(list) do
				if m and m.line then
					mods[#mods + 1] = stripColorCodes(m.line)
				end
			end
		end
	end
	local validSlots = {}
	local primary = ""
	local okP, p = pcall(function() return item:GetPrimarySlot() end)
	if okP and p then primary = p end
	if primary == "Ring 1" or primary == "Ring 2" or primary == "Ring" then
		validSlots = { "Ring 1", "Ring 2" }
	elseif primary == "Weapon 1" then
		if item.base and item.base.weapon and item.base.type and data.weaponTypeInfo[item.base.type] and data.weaponTypeInfo[item.base.type].oneHand then
			validSlots = { "Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap" }
		else
			validSlots = { "Weapon 1", "Weapon 1 Swap" }
		end
	elseif primary == "Weapon 2" then
		validSlots = { "Weapon 2", "Weapon 2 Swap" }
	elseif primary == "Flask 1" or primary == "Flask" then
		validSlots = { "Flask 1", "Flask 2" }
	elseif primary == "Charm 1" or primary == "Charm" then
		validSlots = { "Charm 1", "Charm 2", "Charm 3" }
	elseif primary ~= "" then
		validSlots = { primary }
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
		resolvedSlot = primary,
		validSlots = validSlots,
	}
end

local CORE_GEAR_SLOTS = {
	"Weapon 1", "Weapon 2", "Helmet", "Body Armour",
	"Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt",
}

local DISPLAY_SLOTS = {
	"Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap",
	"Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt",
	"Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3",
}

local function activeSlotKey(slotName, weaponSet)
	if (slotName == "Weapon 1" or slotName == "Weapon 2") and weaponSet == 2 then
		return slotName .. " Swap"
	end
	return slotName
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
			rows[#rows + 1] = {
				slotName = slotKey,
				itemName = "(Empty)",
				rarity = "EMPTY",
				empty = true,
				dpsContributionPct = 0,
				ehpContributionPct = 0,
				score = -100,
			}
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

local function extractTree()
	local spec = build.spec
	local included = {}
	local order = {}
	local hopDist = {}
	local queue = {}

	-- Always include class start, ascendancy start, and all allocated nodes
	if spec.curClass and spec.curClass.startNodeId and spec.nodes[spec.curClass.startNodeId] then
		local sid = spec.curClass.startNodeId
		included[sid] = true
		hopDist[sid] = 0
		order[#order + 1] = sid
		queue[#queue + 1] = sid
	end
	for nid, node in pairs(spec.allocNodes or {}) do
		if type(nid) == "number" and spec.nodes[nid] and not included[nid] then
			included[nid] = true
			hopDist[nid] = 0
			order[#order + 1] = nid
			queue[#queue + 1] = nid
		end
	end
	-- Also include current ascendancy nodes so players can inspect ascendancy options
	local ascName = spec.curAscendClass and spec.curAscendClass.name
	if ascName and ascName ~= "" then
		for nid, node in pairs(spec.nodes) do
			if node.ascendancyName == ascName and not included[nid] then
				included[nid] = true
				hopDist[nid] = 1
				order[#order + 1] = nid
			end
		end
	end

	-- Expand 2 hops outward from allocated frontier (capped for snappy 60fps canvas)
	local MAX_NODES = 520
	local head = 1
	while head <= #queue and #order < MAX_NODES do
		local cid = queue[head]
		head = head + 1
		local d = hopDist[cid] or 0
		if d < 3 then
			local cnode = spec.nodes[cid]
			if cnode and cnode.linked then
				for _, ln in ipairs(cnode.linked) do
					local lid = ln.id
					if lid and not included[lid] and spec.nodes[lid] then
						-- skip other ascendancies
						if (not ln.ascendancyName) or ln.ascendancyName == ascName then
							if #order < MAX_NODES then
								included[lid] = true
								hopDist[lid] = d + 1
								order[#order + 1] = lid
								if d + 1 < 3 then
									queue[#queue + 1] = lid
								end
							end
						end
					end
				end
			end
		end
	end

	local nodes = {}
	local edgeSeen = {}
	local edges = {}
	for _, nid in ipairs(order) do
		local n = spec.nodes[nid]
		local sdLines = {}
		if n.sd then
			for _, line in ipairs(n.sd) do
				sdLines[#sdLines + 1] = stripColorCodes(line)
			end
		end
		local linkedIds = {}
		for _, ln in ipairs(n.linked or {}) do
			if ln.id and included[ln.id] then
				linkedIds[#linkedIds + 1] = ln.id
				local a, b = nid, ln.id
				if a > b then a, b = b, a end
				local ek = a .. ":" .. b
				if not edgeSeen[ek] then
					edgeSeen[ek] = true
					edges[#edges + 1] = { a, b }
				end
			end
		end
		nodes[#nodes + 1] = {
			id = n.id,
			name = stripColorCodes(n.dn or n.name or ""),
			type = n.type or "Normal",
			x = num(n.x),
			y = num(n.y),
			alloc = n.alloc == true,
			allocMode = num(n.allocMode),
			isAscendancy = (n.ascendancyName ~= nil and n.ascendancyName ~= ""),
			ascendancyName = n.ascendancyName or "",
			sd = sdLines,
			pathLen = (n.path and #n.path) or 0,
			dependCount = (n.depends and #n.depends) or 0,
			linkedIds = linkedIds,
			hop = hopDist[nid] or 0,
		}
	end

	return {
		classId = spec.curClassId or 0,
		ascendClassId = spec.curAscendClassId or 0,
		nodes = nodes,
		edges = edges,
	}
end

local function extractSkills()
	local groups = {}
	for gi, g in ipairs(build.skillsTab.socketGroupList or {}) do
		local gems = {}
		for mi, gem in ipairs(g.gemList or {}) do
			local ge = gem.grantedEffect or (gem.gemData and gem.gemData.grantedEffect)
			local isSupport = (ge and ge.support == true) or false
			local spiritCost = 0
			if gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.levels then
				local lvlData = gem.gemData.grantedEffect.levels[gem.level or 1] or gem.gemData.grantedEffect.levels[1]
				if lvlData and lvlData.spiritReservationFlat then
					spiritCost = num(lvlData.spiritReservationFlat)
				end
			end
			gems[#gems + 1] = {
				index = mi,
				name = stripColorCodes(gem.nameSpec or (gem.gemData and gem.gemData.name) or "Gem"),
				level = num(gem.level or 1),
				quality = num(gem.quality or 0),
				enabled = gem.enabled ~= false,
				isSupport = isSupport,
				spiritCost = spiritCost,
			}
		end
		groups[#groups + 1] = {
			index = gi,
			label = stripColorCodes(g.label or ""),
			enabled = g.enabled ~= false,
			slot = g.slot or "",
			mainActiveSkill = num(g.mainActiveSkill or 1),
			gems = gems,
		}
	end
	return {
		mainSocketGroup = num(build.mainSocketGroup or 1),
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
	if cfgSet and cfgSet.customModsList and #cfgSet.customModsList > 0 then
		local parts = {}
		for _, blk in ipairs(cfgSet.customModsList) do
			if blk.enabled ~= false and blk.text and #blk.text > 0 then
				parts[#parts + 1] = blk.text
			end
		end
		if #parts > 0 then
			activeCustomMods = table.concat(parts, "\n")
		end
	end
	return {
		options = options,
		customMods = activeCustomMods,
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

	local gearSlots = {}
	for _, slotName in ipairs(DISPLAY_SLOTS) do
		local slotCtrl = build.itemsTab.slots[slotName]
		local itemId = slotCtrl and slotCtrl.selItemId or 0
		local item = itemId > 0 and build.itemsTab.items[itemId] or nil
		local summary = itemSummary(item)
		gearSlots[#gearSlots + 1] = {
			slotName = slotName,
			itemId = itemId,
			empty = (item == nil),
			name = summary and summary.name or "",
			baseName = summary and summary.baseName or "",
			rarity = summary and summary.rarity or "EMPTY",
			type = summary and summary.type or "",
			raw = summary and summary.raw or "",
			mods = summary and summary.mods or {},
			isWeaponSwap = (slotName:find("Swap") ~= nil),
		}
	end

	local className = (spec and spec.curClass and spec.curClass.name) or "Unknown"
	local ascName = (spec and spec.curAscendClass and spec.curAscendClass.name) or "None"
	local maxPts = 99 + num(build.maxWeaponSets or 24) + num(build.calcsTab.mainOutput and build.calcsTab.mainOutput.ExtraPoints)

	return {
		meta = {
			name = stripColorCodes(build.buildName or "Untitled Build"),
			level = num(build.characterLevel or 1),
			className = className,
			ascendClassName = ascName,
			weaponSet = weaponSet,
			pobVersion = tostring(launch.versionNumber or "1.0"),
			pobCommit = "cce19dd",
			pointsUsed = num(pointsUsed),
			pointsMax = num(maxPts),
			ascUsed = num(ascUsed),
			ascMax = 8,
		},
		vitals = extractVitals(build.calcsTab.mainOutput),
		warnings = warnings,
		gear = gearSlots,
		weakestSlots = computeWeakestSlots(),
		skills = extractSkills(),
		tree = extractTree(),
		config = extractConfig(),
	}
end

local boot_ms = math.floor((os.clock() - boot_t0) * 1000)

-- Command dispatcher
local function dispatch(cmd, params)
	params = params or {}
	if cmd == "ping" then
		return {
			version = "0.1.0",
			pobVersion = tostring(launch.versionNumber or "1.0"),
			pobCommit = "cce19dd",
			bootMs = boot_ms,
		}
	elseif cmd == "load_xml" then
		local xml = params.xml
		if type(xml) ~= "string" or xml == "" then
			error("missing xml parameter")
		end
		loadBuildFromXML(xml, params.name or "Imported Build")
		runRecalc()
		return extractSnapshot()
	elseif cmd == "load_json" then
		local rawJson = params.json
		if type(rawJson) ~= "string" or rawJson == "" then
			error("missing json parameter")
		end
		local parsed, _, errDecode = dkjson.decode(rawJson)
		if errDecode or type(parsed) ~= "table" then
			error("Invalid character JSON: " .. tostring(errDecode or "expected JSON object"))
		end
		if not parsed.character then
			error("JSON is missing a 'character' object (expected GGG PoE API character response).")
		end
		loadBuildFromJSON(rawJson)
		build.buildName = tostring(params.name or (parsed.character.name) or "Imported Character")
		build.itemsTab:PopulateSlots()
		build.configTab:BuildModList()
		runRecalc()
		return extractSnapshot()
	elseif cmd == "get_snapshot" then
		return extractSnapshot()
	elseif cmd == "preview_item" then
		local rawText = params.rawText
		if type(rawText) ~= "string" or rawText == "" then
			error("missing rawText parameter")
		end
		local item = new("Item"):Item(rawText)
		if not item or not item.base then
			error("Could not parse item text. Include 'Item Class:', 'Rarity:', and a valid PoE 2 base item name.")
		end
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
		local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
		local newOut = calcFunc({ repSlotName = slotName, repItem = item })
		summary.resolvedSlot = slotName
		return {
			item = summary,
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
		local item = new("Item"):Item(rawText)
		if not item or not item.base then
			error("Could not parse item text.")
		end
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
	elseif cmd == "set_weapon_set" then
		local setNum = tonumber(params.set) or 1
		if setNum < 1 or setNum > 2 then setNum = 1 end
		build.itemsTab.activeItemSet.weaponSet = setNum
		build.itemsTab:AddUndoState()
		runRecalc()
		return extractSnapshot()
	elseif cmd == "set_config" then
		if params.customMods ~= nil then
			local txt = tostring(params.customMods)
			build.configTab.input.customMods = txt
			local cfgSet = build.configTab.configSets and build.configTab.configSets[build.configTab.activeConfigSetId]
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
	elseif cmd == "skill_action" then
		local op = params.op
		if op == "select_main" then
			local gi = tonumber(params.groupIndex) or 1
			if build.skillsTab.socketGroupList[gi] then
				build.mainSocketGroup = gi
				build.calcsTab.input.skill_number = gi
			end
		elseif op == "toggle_group" then
			local gi = tonumber(params.groupIndex) or 1
			local grp = build.skillsTab.socketGroupList[gi]
			if grp then grp.enabled = (params.enabled == true) end
		elseif op == "toggle_gem" then
			local gi = tonumber(params.groupIndex) or 1
			local mi = tonumber(params.gemIndex) or 1
			local grp = build.skillsTab.socketGroupList[gi]
			if grp and grp.gemList[mi] then
				grp.gemList[mi].enabled = (params.enabled == true)
				build.skillsTab:ProcessSocketGroup(grp)
			end
		elseif op == "set_gem_stats" then
			local gi = tonumber(params.groupIndex) or 1
			local mi = tonumber(params.gemIndex) or 1
			local grp = build.skillsTab.socketGroupList[gi]
			if grp and grp.gemList[mi] then
				if params.level ~= nil then
					grp.gemList[mi].level = math.max(1, math.min(20, math.floor(tonumber(params.level) or 1)))
				end
				if params.quality ~= nil then
					grp.gemList[mi].quality = math.max(0, math.min(23, math.floor(tonumber(params.quality) or 0)))
				end
				build.skillsTab:ProcessSocketGroup(grp)
			end
		elseif op == "paste_group" then
			local text = tostring(params.text or "")
			if text == "" then error("empty socket group text") end
			-- Override Paste() transiently so PasteSocketGroup uses supplied text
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
	elseif cmd == "tree_action" then
		local op = params.op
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
			if node.alloc then
				build.spec:DeallocNode(node)
			else
				build.spec:AllocNode(node)
			end
			build.spec:AddUndoState()
			runRecalc()
			return extractSnapshot()
		else
			error("Unknown tree_action op: " .. tostring(op))
		end
	elseif cmd == "export_xml" then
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
