-- Helpers judged fairly (2.4): what each skill does for the others, and one number for the whole build.
-- Loaded by pathtune_worker.lua after support_planner.lua. Names no gem and no class. Everything it reads lives in one call:
-- nothing is kept at file level, so a second build never sees numbers of the first.
return function(Upgrade, h)
	local num = h.num
	local H = {}
	Upgrade.H = H

	-- ---------- switches on the Config screen ----------
	-- A choice about the calculation, not something that happens in a fight
	local NOT_A_STATE = { ignoreJewelLimits = true, companionInPresence = true, EVBypass = true, inDemonForm = true }
	function H.switches(kind)
		local out, controls = {}, build.configTab.varControls
		for _, v in ipairs(h.configOptions) do
			local c = v.var and controls[v.var]
			if c and v.type == kind and v.apply and not NOT_A_STATE[v.var] then
				local s = c.shown
				if type(s) == "function" then s = s() end
				if s then out[#out + 1] = v end
			end
		end
		return out
	end
	-- The mods one switch adds: for the player, for the enemy
	function H.modsOf(option, value)
		local a, b = new("ModList"):ModList(), new("ModList"):ModList()
		option.apply(value, a, b, build)
		return a, b
	end

	-- ---------- a fast calculator for one skill, with effects added on top ----------
	-- PoB's cached tree and items are reused. `skills` must not be: it keeps the skills of the other weapon set as they were.
	local REUSE = { nodeAlloc = true, requirementsItems = true }
	-- For the time of one call the mods go into the cached base AND the config list: PoB reads the base while it builds the skills,
	-- and builds a second base from the config list for skills of the other weapon set
	local function push(db, list)
		for _, m in ipairs(list) do
			db.mods[m.name] = db.mods[m.name] or {}
			table.insert(db.mods[m.name], m)
		end
	end
	local function pop(db, list)
		for i = #list, 1, -1 do
			local t = db.mods[list[i].name]
			assert(table.remove(t) == list[i])
			if #t == 0 then db.mods[list[i].name] = nil end
		end
	end
	-- `lists` holds pairs from H.modsOf. The settings are those of the moment the calculator is made.
	function H.calculator(gi)
		local tab, calcs = build.configTab, build.calcsTab.calcs
		local function as(fn, ...)
			local keep = build.mainSocketGroup
			build.mainSocketGroup = gi
			local r = { pcall(fn, ...) }
			build.mainSocketGroup = keep
			if not r[1] then error(r[2], 0) end
			return unpack(r, 2, 5)
		end
		local _, pdb, edb, mdb = as(calcs.initEnv, build, "CALCULATOR")
		local env
		local function run()
			env = calcs.initEnv(build, "CALCULATOR", nil, { cachedPlayerDB = pdb, cachedEnemyDB = edb, cachedMinionDB = mdb, env = env, accelerate = env and REUSE or nil })
			env.triggerSourceCache = {}
			if H.failAt then
				H.failAt = H.failAt - 1
				if H.failAt <= 0 then H.failAt = nil error("Stopped by a test.", 0) end
			end
			calcs.perform(env)
			return env.player.output, env
		end
		return function(lists)
			lists = lists or {}
			local playerMods, enemyMods = tab.modList, tab.enemyModList
			for _, l in ipairs(lists) do
				push(pdb, l[1])
				push(edb, l[2])
				for _, m in ipairs(l[1]) do table.insert(playerMods, m) end
				for _, m in ipairs(l[2]) do table.insert(enemyMods, m) end
			end
			local ok, o, e = pcall(as, run)
			for i = #lists, 1, -1 do
				pop(pdb, lists[i][1])
				pop(edb, lists[i][2])
				for _ = 1, #lists[i][1] do table.remove(playerMods) end
				for _ = 1, #lists[i][2] do table.remove(enemyMods) end
			end
			-- a calculation that stopped half way is no base for the next one
			if not ok then env = nil error(o, 0) end
			return o, e
		end
	end

	-- For tests: every switch on the screen, added on top, against PoB's own full calculation with the switch ticked
	local function flat(o, pre, t)
		t, pre = t or {}, pre or ""
		for k, v in pairs(o) do
			if type(v) == "number" then t[pre .. tostring(k)] = v
			elseif type(v) == "table" and pre == "" and (k == "Minion" or k == "MainHand" or k == "OffHand") then flat(v, k .. ".", t) end
		end
		return t
	end
	local function differ(a, b)
		local out = {}
		a, b = flat(a), flat(b)
		for k, v in pairs(a) do
			local w = b[k]
			if v == v and w ~= nil and math.abs(v - w) > 1e-6 * math.max(1, math.abs(v)) then out[#out + 1] = k end
		end
		table.sort(out)
		return out
	end
	function H.compareStates(params)
		local tab, input = build.configTab, build.configTab.input
		local gi = params.groupIndex or build.mainSocketGroup
		local function full()
			tab:BuildModList()
			local keep = build.mainSocketGroup
			build.mainSocketGroup = gi
			local env = build.calcsTab.calcs.buildOutput(build, "MAIN")
			build.mainSocketGroup = keep
			return env.player.output
		end
		local before = full()
		local res = { states = {}, dps = h.dpsOf(before), mods = #tab.modList + #tab.enemyModList }
		local off = {}
		for _, v in ipairs(H.switches("check")) do if not input[v.var] then off[#off + 1] = v end end
		local calc = H.calculator(gi)
		for _, v in ipairs(off) do
			local a, b = H.modsOf(v, true)
			local ok, out = pcall(calc, { { a, b } })
			if not ok then error(#tab.modList + #tab.enemyModList == res.mods and out or "An effect was left behind.", 0) end
			local fast = flat(out)
			input[v.var] = true
			local d = differ(full(), fast)
			input[v.var] = nil
			tab:BuildModList()
			res.states[#res.states + 1] = { var = v.var, diffs = #d, first = d[1], changes = #differ(before, fast) > 0 }
		end
		res.restored = #differ(before, full()) == 0 and #tab.modList + #tab.enemyModList == res.mods
		return res
	end
end
