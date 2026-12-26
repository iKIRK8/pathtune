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

local function extractTreeStatic()
	local spec = build.spec
	local tree = spec and spec.tree
	if not tree then
		return { treeVersion = "1_0", classes = {}, groups = {}, nodes = {}, edges = {} }
	end
	local scaleImage = num(tree.scaleImage)
	if scaleImage == 0 then scaleImage = 1 end
	local orbitRadii = tree.orbitRadii or {}

	-- Classes & Ascendancies
	local classes = {}
	for cid, cls in pairs(tree.classes or {}) do
		if type(cid) == "number" and type(cls) == "table" then
			local ascs = { { id = 0, name = "None" } }
			for aid, acls in pairs(cls.classes or {}) do
				if type(aid) == "number" and aid > 0 and type(acls) == "table" then
					ascs[#ascs + 1] = { id = aid, name = stripColorCodes(acls.name or ("Ascendancy " .. aid)) }
				end
			end
			table.sort(ascs, function(a, b) return a.id < b.id end)
			classes[#classes + 1] = {
				id = cid,
				name = stripColorCodes(cls.name or ("Class " .. cid)),
				startNodeId = num(cls.startNodeId),
				ascendancies = ascs,
			}
		end
	end
	table.sort(classes, function(a, b) return a.id < b.id end)

	-- Group wheel rings
	local groups = {}
	for gid, grp in pairs(tree.groups or {}) do
		if type(grp) == "table" and grp.x and grp.y and grp.n and #grp.n >= 2 then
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

	-- All nodes in the PoE 2 tree
	local nodes = {}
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
		if type(nid) == "number" and type(n) == "table" and n.x and n.y then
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
							stats = ostats,
						}
					end
				end
			end
			nodes[#nodes + 1] = {
				id = n.id,
				name = stripColorCodes(n.dn or n.name or ""),
				type = n.type or "Normal",
				x = math.floor(num(n.x) + 0.5),
				y = math.floor(num(n.y) + 0.5),
				isAscendancy = (n.ascendancyName ~= nil and n.ascendancyName ~= ""),
				ascendancyName = n.ascendancyName or "",
				isAttribute = (n.isAttribute == true),
				isQuestReward = (n.isQuestReward == true),
				isOnlyWeaponSet = (n.isOnlyWeaponSet == true),
				sd = sdLines,
				options = opts,
			}

			-- Build connectors using exact PoB 2 PassiveTree:BuildConnector arc geometry
			local rawConns = n.connections
			if type(rawConns) == "table" and #rawConns > 0 then
				for _, conn in ipairs(rawConns) do
					local otherId = type(conn) == "table" and conn.id or conn
					local other = otherId and spec.nodes[otherId]
					if other and other.x and other.y then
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
			else
				for _, ln in ipairs(n.linked or {}) do
					if ln.id and spec.nodes[ln.id] then
						local a, b = nid, ln.id
						if a > b then a, b = b, a end
						local ek = a .. ":" .. b
						if not edgeSeen[ek] then
							edgeSeen[ek] = true
							edges[#edges + 1] = { a, b }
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
	local ws1, ws2 = 0, 0

	for nid, node in pairs(spec.allocNodes or {}) do
		if type(nid) == "number" and node then
			local am = num(node.allocMode)
			if am == 1 then ws1 = ws1 + 1 elseif am == 2 then ws2 = ws2 + 1 end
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
				sd = osd,
				effectId = num(ov.variantEffectId or ov.id),
			}
		end
	end

	for nid, n in pairs(spec.nodes or {}) do
		if type(nid) == "number" and type(n) == "table" then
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
				jewels[#jewels + 1] = {
					nodeId = nid,
					itemId = num(itemId),
					itemName = item and stripColorCodes(item.name or item.baseName or "") or "",
					rarity = item and (item.rarity or "NORMAL") or "EMPTY",
					radius = radius,
				}
			end
		end
	end
	table.sort(questNodes, function(a, b) return a.name < b.name end)

	return {
		treeVersion = tostring(spec.treeVersion or "1_0"),
		classId = num(spec.curClassId),
		ascendClassId = num(spec.curAscendClassId),
		allocMode = num(spec.allocMode),
		weaponSet1Used = ws1,
		weaponSet2Used = ws2,
		weaponSetMax = num(build.maxWeaponSets or 24),
		allocNodes = allocNodes,
		frontier = frontier,
		overrides = overrides,
		questNodes = questNodes,
		jewels = jewels,
	}
end

local function extractSets()
	pcall(function() build:SyncLoadouts(true) end)
	local loadouts = {}
	local activeName = (type(build.activeLoadout) == "table" and build.activeLoadout.name) or ""
	local activeIdx = (type(build.activeLoadout) == "number" and build.activeLoadout) or 0
	for idx, lo in ipairs(build.loadoutsList or {}) do
		if type(lo) == "table" and lo.name then
			local isActive = (activeIdx > 0 and idx == activeIdx) or (activeName ~= "" and lo.name == activeName)
			loadouts[#loadouts + 1] = {
				name = stripColorCodes(lo.name),
				specId = num(lo.specId),
				itemSetId = num(lo.itemSetId),
				skillSetId = num(lo.skillSetId),
				configSetId = num(lo.configSetId),
				active = isActive,
			}
		end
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
		sets = extractSets(),
		config = extractConfig(),
	}
end

local boot_ms = math.floor((os.clock() - boot_t0) * 1000)

-- Command dispatcher
local function dispatch(cmd, params)
	params = params or {}
	if cmd == "ping" then
		return {
			version = "0.2.0",
			pobVersion = tostring(launch.versionNumber or "1.0"),
			pobCommit = "cce19dd",
			bootMs = boot_ms,
		}
	elseif cmd == "get_tree_static" then
		return extractTreeStatic()
	elseif cmd == "new_blank_build" then
		local cid = math.floor(tonumber(params.classId) or 0)
		local bname = tostring(params.name or "New Build")
		local blankXml = string.format(
			'<PathOfBuilding2><Build level="1" targetVersion="0_1" className="" ascendClassName="None" mainSocketGroup="1"/><Tree activeSpec="1"><Spec title="Default" treeVersion="%s" classId="%d" ascendClassId="0" nodes=""/></Tree><Skills activeSkillSet="1"><SkillSet id="1"/></Skills><Items activeItemSet="1"><ItemSet id="1"/></Items><Config activeConfigSet="1"><ConfigSet id="1" title="Default"/></Config></PathOfBuilding2>',
			tostring(latestTreeVersion or "1_0"),
			cid
		)
		loadBuildFromXML(blankXml, bname)
		if build.spec and build.spec.SelectClass then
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
		pcall(function() build:SyncLoadouts(true) end)
		if params.name and tostring(params.name) ~= "" then
			local target = tostring(params.name)
			for _, lo in ipairs(build.loadoutsList or {}) do
				if lo.name == target or stripColorCodes(lo.name) == target then
					build:SetActiveLoadout(lo)
					break
				end
			end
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
		if op == "set_alloc_mode" then
			local am = math.max(0, math.min(2, math.floor(tonumber(params.allocMode) or 0)))
			build.spec.allocMode = am
			build.spec:BuildAllDependsAndPaths()
			runRecalc()
			return extractSnapshot()
		elseif op == "power_report" then
			local stat = tostring(params.stat or "CombinedDPS")
			local maxDepth = math.max(1, math.min(6, math.floor(tonumber(params.maxDepth) or 4)))
			local limit = math.max(5, math.min(40, math.floor(tonumber(params.limit) or 15)))
			local calcFunc, baseOut = build.calcsTab:GetMiscCalculator()
			baseOut = baseOut or build.calcsTab.mainOutput or {}
			local function pickStat(out)
				if stat == "TotalEHP" then return num(out.TotalEHP)
				elseif stat == "Life" then return num(out.Life)
				else return num(out.CombinedDPS > 0 and out.CombinedDPS or out.TotalDPS) end
			end
			local baseVal = pickStat(baseOut)
			local ascName = build.spec.curAscendClass and build.spec.curAscendClass.name or ""
			local candidates = {}
			for nid, n in pairs(build.spec.nodes or {}) do
				if type(nid) == "number" and not n.alloc and n.path and #n.path >= 1 and #n.path <= maxDepth then
					if (n.type == "Notable" or n.type == "Keystone") and ((not n.ascendancyName) or n.ascendancyName == "" or n.ascendancyName == ascName) then
						candidates[#candidates + 1] = n
					end
				end
			end
			-- Cap evaluations at 120 closest notables so heatmap stays sub-second
			table.sort(candidates, function(a, b) return #a.path < #b.path end)
			local results = {}
			local maxPerPt = 0
			local maxEval = math.min(#candidates, 120)
			for i = 1, maxEval do
				local n = candidates[i]
				local add = {}
				for _, pn in ipairs(n.path) do add[pn] = true end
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
							nodeId = n.id,
							name = stripColorCodes(n.dn or n.name or ""),
							type = n.type or "Notable",
							points = pts,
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
				local norm = maxPerPt > 0 and math.min(1, r.perPointPct / maxPerPt) or 0
				scores[tostring(r.nodeId)] = math.floor(norm * 1000 + 0.5) / 1000
				if i <= limit then
					top[#top + 1] = r
				end
			end
			return {
				stat = stat,
				maxDepth = maxDepth,
				evaluated = maxEval,
				top = top,
				scores = scores,
			}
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
				build.spec.allocMode = math.max(0, math.min(2, math.floor(tonumber(params.allocMode) or 0)))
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
				build.spec.allocMode = math.max(0, math.min(2, math.floor(tonumber(params.allocMode) or 0)))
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
