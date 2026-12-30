-- Builds that keep running (2.5b): finds supports, passives and gear modifiers that let the main skill go on for as long as the player wants.
-- Loaded by pathtune_worker.lua after support_planner.lua. The search runs in a helper engine, never in the one with the player's build.
return function(Upgrade, h)
	local num, dpsOf = h.num, h.dpsOf
	-- Seconds of use without a pause, starting with a full Mana flask. false = income covers the cost for ever, without a flask
	local LENGTHS = { short = 30, boss = 60, forever = false }
	local W = Upgrade.W
	local ELEMENTS = { "Fire", "Cold", "Lightning" }

	local function effectOf(gm) return gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect) end
	local function isSup(gm) local ge = effectOf(gm) return ge ~= nil and ge.support == true end

	-- ---------- how long the build lasts ----------
	-- All uses of the best plain Mana flask for this level. PoB gives no recharge, so it counts once.
	local flasks = {}
	local function flask()
		local level = build.characterLevel
		if flasks[level] then return flasks[level] end
		local best
		for _, b in pairs(data.itemBases) do
			local name = b.name or ""
			if b.type == "Flask" and b.subType == "Mana" and num(b.req and b.req.level) <= level and b.flask.mana and not b.hidden
				and name:find("Flask$") and not name:find("^Rune%a+ed ") and (not best or b.flask.mana > best.flask.mana) then best = b end
		end
		local f = { total = 0, rate = 0 }
		if best then
			local d = new("Item"):Item(W.itemText(best)).flaskData
			f = { name = best.name, total = num(d.manaTotal) * math.floor(num(d.chargesMax) / num(d.chargesUsed)), rate = num(d.manaTotal) / num(d.duration) }
		end
		flasks[level] = f
		return f
	end

	-- Some supports take Life on every use, and PoB does not count that as a cost
	local taken = {}
	local function lifeTaken(ge)
		if taken[ge] == nil then
			local ok, stats = pcall(Upgrade.supportStats, ge)
			taken[ge] = ok and num(stats["sacrifice_%_life_on_skill_use"]) or 0
		end
		return taken[ge]
	end

	-- Cost and income of the main skill in one second, used without a pause
	local function flow(out, supports)
		local uses = num(out.ManaCost) > 0 and num(out.ManaPerSecondCost) / num(out.ManaCost) or num(out.Speed)
		local share = 0
		for _, ge in ipairs(supports) do share = share + lifeTaken(ge) end
		return {
			manaCost = num(out.ManaPerSecondCost), manaIn = num(out.ManaRegenRecovery) + Upgrade.gain(out, "Mana"),
			mana = num(out.ManaUnreserved) > 0 and num(out.ManaUnreserved) or num(out.Mana),
			lifeCost = num(out.LifePerSecondCost) + uses * share / 100 * num(out.Life), lifeIn = num(out.LifeRegenRecovery) + Upgrade.gain(out, "Life"),
			-- Life is only spent down to Low Life, never to zero
			life = math.max(0, (num(out.LifeUnreserved) > 0 and num(out.LifeUnreserved) or num(out.Life)) - 0.35 * num(out.Life)),
		}
	end
	-- How much of the cost is not covered over this time, 0 to 1, for Mana and Life
	local function short(f, seconds)
		local mana, life = 0, 0
		if f.manaCost > 0 then
			-- A flask cannot give its Mana faster than its rate
			local spare = f.manaIn + (seconds and math.min((f.mana + flask().total) / seconds, math.max(flask().rate, f.mana / seconds)) or 0)
			mana = math.max(0, f.manaCost - spare) / f.manaCost
		end
		local loss = f.lifeCost - f.lifeIn
		if loss > 0 then life = math.max(0, loss - (seconds and f.life / seconds or 0)) / math.max(f.lifeCost, loss) end
		return mana, life
	end

	-- For the screen: seconds until Mana (with one full flask) or Life runs out, 999 = never, and which lengths the build lasts
	function Upgrade.fight(out, supports)
		local f, fl = flow(out, supports), flask()
		local ok = {}
		for name, seconds in pairs(LENGTHS) do
			local mana, life = short(f, seconds)
			ok[name] = mana < 1e-6 and life < 1e-6
		end
		local need, loss, manaS, lifeS = f.manaCost - f.manaIn, f.lifeCost - f.lifeIn, 999, 999
		if need > 0.001 then
			manaS = (f.mana + fl.total) / need
			if need > fl.rate then manaS = math.min(manaS, f.mana / (need - fl.rate)) end
		end
		if loss > 0.001 then lifeS = f.life / loss end
		return { mana = math.min(999, manaS), life = math.min(999, lifeS), flask = fl.name, ok = ok }
	end

	-- ---------- the search ----------
	-- Takes some pieces out, fills the room again, and keeps what is better. Limits have a price at first and are hard in the
	-- second half. Only states inside every limit can win. P: sec, seed, seconds (one of LENGTHS), targets (the gear list of the guided build).
	-- `rest` is called between measurements, so the caller can cut the work into slices.
	local function search(P, rest)
		local calcs, spec, tab, items = build.calcsTab.calcs, build.spec, build.configTab, build.itemsTab
		local t0 = os.clock()
		math.randomseed(P.seed * 7 + 1)

		local MAIN = build.skillsTab.socketGroupList[build.mainSocketGroup]
		local gems, start, mainGem = MAIN.gemList, {}, nil
		for _, gm in ipairs(gems) do
			if isSup(gm) then start[#start + 1] = { name = gm.nameSpec, ge = effectOf(gm), inst = gm } elseif not mainGem then mainGem = gm end
		end
		if not mainGem then error("Choose a main skill first.", 0) end

		-- What is worn and used now
		local CUR = { sup = { unpack(start) }, gear = {}, lvl = mainGem.level }

		-- ----- measuring a state without changing the build -----
		local shown
		local function setSup(list)
			mainGem.level = CUR.lvl
			local key = { tostring(CUR.lvl) }
			for _, s in ipairs(list) do key[#key + 1] = s.name end
			key = table.concat(key, "|")
			if key == shown then return end
			local new = {}
			for _, gm in ipairs(gems) do if not isSup(gm) then new[#new + 1] = gm end end
			for _, s in ipairs(list) do new[#new + 1] = s.inst end
			MAIN.gemList = new
			build.skillsTab:ProcessSocketGroup(MAIN)
			shown = key
		end
		local parsed = {}
		local function perform(add, rem, lines)
			local n = #tab.modList
			for _, l in ipairs(lines) do
				parsed[l] = parsed[l] or { modLib.parseMod(l) }
				for _, m in ipairs(parsed[l][1] or {}) do table.insert(tab.modList, m) end
			end
			local ok, env = pcall(calcs.initEnv, build, "CALCULATOR", { addNodes = add, removeNodes = rem })
			local err = env
			if ok then env.triggerSourceCache = {}; ok, err = pcall(calcs.perform, env) end
			for _ = n + 1, #tab.modList do table.remove(tab.modList) end
			if not ok then error(err, 0) end
			return env.player.output
		end
		-- Attribute passives on the way give +5 of one attribute: first what is missing, then the class's own
		local ATTR = { Str = "Strength", Dex = "Dexterity", Int = "Intelligence" }
		local OWN = ({ Witch = "Int", Sorceress = "Int", Ranger = "Dex", Huntress = "Dex", Monk = "Dex" })[spec.curClass.name] or "Str"
		local function ev(sup, gear, add, rem)
			rest()
			setSup(sup)
			local undo, free = {}, 0
			for slot, it in pairs(gear) do local id = items.slots[slot].selItemId; undo[id] = items.items[id]; items.items[id] = it end
			for n in pairs(add or {}) do if n.isAttribute then free = free + 1 end end
			local function lines(pick)
				local t = {}
				for k, c in pairs(pick) do if c > 0 then t[#t + 1] = string.format("+%d to %s", 5 * c, ATTR[k]) end end
				return t
			end
			local ok, out = pcall(function()
				local o = perform(add, rem, lines({ [OWN] = free }))
				if free > 0 then
					local pick, left = {}, free
					for _, k in ipairs({ "Str", "Dex", "Int" }) do
						local have = num(o[k]) - (k == OWN and 5 * free or 0)
						local c = math.min(left, math.max(0, math.ceil((num(o["Req" .. k]) - have) / 5)))
						if c > 0 then pick[k] = c; left = left - c end
					end
					pick[OWN] = (pick[OWN] or 0) + left
					if pick[OWN] ~= free then o = perform(add, rem, lines(pick)) end
				end
				return o
			end)
			for id, it in pairs(undo) do items.items[id] = it end
			if not ok then error(out, 0) end
			return out
		end

		-- ----- what can be chosen -----
		-- Two supports of one family cannot be used together
		local function clash(list, s, skip)
			for _, x in ipairs(list) do if x ~= skip and (x.name == s.name or Upgrade.sameFamily(x.ge, s.ge)) then return true end end
			return false
		end
		local legal = {}
		do
			setSup(start)
			local env = calcs.initEnv(build, "CALCULATOR")
			calcs.perform(env)
			local act, ids = build.calcsTab.mainEnv.player.mainSkill, {}
			for id in pairs(data.gems) do ids[#ids + 1] = id end
			table.sort(ids)
			for _, id in ipairs(ids) do
				local g = data.gems[id]
				local ge = g.grantedEffect
				local tier = num(g.Tier)
				if ge and ge.support and g.name and Upgrade.gemExists(g) and not (g.tags and g.tags.lineage) and tier > 0 and not g.hidden
					and (W.SUPPORT_LEVEL[tier] or 999) <= build.characterLevel then
					local ok, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, env.player.mainSkill)
					if ok and fits then
						local glory = false
						local okS, _, lines = pcall(Upgrade.supportStats, ge)
						for _, l in ipairs(okS and lines or {}) do if l:lower():find("requires? [%d%.]+ glory") then glory = true end end
						if not glory and #Upgrade.needs(ge, act) == 0 then
							legal[#legal + 1] = { name = g.name, ge = ge, inst = { level = 1, quality = 0, enabled = true, count = 1, enableGlobal1 = true,
								enableGlobal2 = true, gemId = g.id, nameSpec = g.name, skillId = g.grantedEffectId, gemData = g } }
						end
					end
				end
			end
		end

		-- For each slot with an example item: the item without modifiers, and every modifier it can have at a middle roll
		local MODS = 4
		local SLOT, order, KEEP = {}, {}, {}
		do
			local pool = Upgrade.modPool(true)
			for _, s in ipairs(W.GEAR) do
				local it = items.items[items.slots[s].selItemId]
				if it and it.rarity == "RARE" then
					local list, worn = {}, {}
					for hash, m in pairs(Upgrade.bestRolls(pool, it.base)) do
						list[#list + 1] = { hash = tostring(hash), line = h.interpolateModRanges(m[1], 50), group = m.group or tostring(hash), kind = m.type }
					end
					table.sort(list, function(a, b) if a.line ~= b.line then return a.line < b.line end return a.hash < b.hash end)
					for _, l in ipairs(it.explicitModLines) do
						local hit
						for _, m in ipairs(list) do if m.line == l.line then hit = m end end
						-- shortcut: only gear the guided build made can be searched, real items need their own rolls kept
						if not hit then error("The gear is not from the guided build.", 0) end
						worn[#worn + 1] = hit
						if s == "Boots" and l.line:find("Movement Speed") then KEEP[hit] = true end -- boots keep their movement speed
					end
					local bare = Upgrade.clone(it)
					bare.explicitModLines, bare.enchantModLines = {}, {}
					bare:BuildAndParseRaw()
					SLOT[s], CUR.gear[s] = { base = bare, list = list, seen = {} }, worn
					order[#order + 1] = s
				end
			end
		end
		local function itemOf(slot, mods)
			local t = {}
			for i, m in ipairs(mods) do t[i] = m.line end
			table.sort(t)
			local key, seen = table.concat(t, "|"), SLOT[slot].seen
			if not seen[key] then
				local c = Upgrade.clone(SLOT[slot].base)
				for _, l in ipairs(t) do c.explicitModLines[#c.explicitModLines + 1] = { line = l } end
				c:BuildAndParseRaw()
				seen[key] = c
			end
			return seen[key]
		end
		local function measure(sup, gear, add, rem)
			local g = {}
			for s, m in pairs(gear) do g[s] = itemOf(s, m) end
			return ev(sup, g, add, rem)
		end
		local function fits(mods, m, skip)
			local k = 0
			for _, x in ipairs(mods) do
				if x ~= skip then
					if x.group == m.group or x.line == m.line then return false end
					if x.kind == m.kind then k = k + 1 end
				end
			end
			return k < 3
		end

		-- ----- the limits: at least as sturdy as the build the search starts from -----
		local first = measure(CUR.sup, CUR.gear)
		local REF = Upgrade.measure(first)
		-- Damage taken from Mana would empty it and PoB does not count that. Only what the ascendancy forces is allowed.
		local forced = 0
		for _, n in pairs(spec.allocNodes) do
			if (n.ascendancyName or "") ~= "" and n.modList then forced = forced + num(n.modList:Sum("BASE", nil, "DamageTakenFromManaBeforeLife")) end
		end
		local KINDS = { "attr", "res", "spirit", "mana", "life", "ehp", "hit", "mom" }
		-- How far a state is outside each limit. 1 = 5 attribute points, 10% resistance, 5 Spirit, or 5% of the others
		local function over(o, sup)
			local m, u = Upgrade.measure(o), { attr = 0, res = 0 }
			for _, a in ipairs({ "Str", "Dex", "Int" }) do u.attr = u.attr + math.max(0, num(o["Req" .. a]) - num(o[a])) / 5 end
			for _, e in ipairs(ELEMENTS) do u.res = u.res + math.max(0, math.min(75, num(first[e .. "Resist"])) - num(o[e .. "Resist"])) / 10 end
			u.spirit = math.max(0, -num(o.SpiritUnreserved)) / 5
			u.ehp = math.max(0, REF.ehp - m.ehp) / REF.ehp / 0.05
			u.hit = math.max(0, REF.hit - m.hit) / REF.hit / 0.05
			local ges = {}
			for i, s in ipairs(sup) do ges[i] = s.ge end
			local mana, life = short(flow(o, ges), P.seconds)
			u.mana, u.life = mana / 0.05, life / 0.05
			u.mom = math.max(0, num(o.sharedMindOverMatter) - forced) / 5
			return u
		end
		local SOFT, HARD = 0.1, 5
		local PRICE, MOM = SOFT, HARD -- never let the search get used to damage taken from Mana
		local function outside(o, sup) local u, v = over(o, sup), 0 for _, k in ipairs(KINDS) do v = v + u[k] end return v end
		local function worth(o) return math.log(math.max(1, dpsOf(o))) + 0.1 * math.log(math.max(1, Upgrade.measure(o).tough)) end
		local function value(o, sup)
			local u, v = over(o, sup), worth(o)
			for _, k in ipairs(KINDS) do v = v - u[k] * (k == "mom" and MOM or PRICE) end
			return v
		end
		local function here() return value(measure(CUR.sup, CUR.gear), CUR.sup) end

		-- ----- filling room, one part at a time -----
		local function doSup()
			local best = here()
			while true do
				local pick
				local function try(t) local v = value(measure(t, CUR.gear), t) if v > best + 1e-6 then best, pick = v, t end end
				if #CUR.sup < 5 then
					for _, s in ipairs(legal) do if not clash(CUR.sup, s) then local t = { unpack(CUR.sup) } t[#t + 1] = s try(t) end end
				end
				if not pick then
					for i = 1, #CUR.sup do
						for _, s in ipairs(legal) do if not clash(CUR.sup, s, CUR.sup[i]) then local t = { unpack(CUR.sup) } t[i] = s try(t) end end
					end
				end
				if not pick then return end
				CUR.sup = pick
			end
		end
		local MINLVL, MAXLVL = math.max(1, num(mainGem.gemData.Tier)), mainGem.level
		local function doLevel()
			local best, at = here(), CUR.lvl
			for l = MINLVL, MAXLVL do
				CUR.lvl = l
				local v = here()
				if v > best + 1e-6 then best, at = v, l end
			end
			CUR.lvl = at
		end
		local function doGear(some)
			local best = here()
			for _, s in ipairs(some or order) do
				while true do
					local pick
					local mods = CUR.gear[s]
					local function try(t) CUR.gear[s] = t local v = here() CUR.gear[s] = mods if v > best + 1e-6 then best, pick = v, t end end
					if #mods < MODS then
						for _, m in ipairs(SLOT[s].list) do if fits(mods, m) then local t = { unpack(mods) } t[#t + 1] = m try(t) end end
					else
						for i, old in ipairs(mods) do
							if not KEEP[old] then
								for _, m in ipairs(SLOT[s].list) do if fits(mods, m, old) then local t = { unpack(mods) } t[i] = m try(t) end end
							end
						end
					end
					if not pick then break end
					CUR.gear[s] = pick
				end
			end
		end
		-- Puts the state on for real. The tree's own rules need to see what is worn
		local function wear()
			setSup(CUR.sup)
			for _, s in ipairs(order) do
				local id = items.slots[s].selItemId
				local it = itemOf(s, CUR.gear[s])
				it.id = id
				items.items[id] = it
			end
			build.calcsTab:BuildOutput()
		end
		local function reachable(depth, want)
			local list = {}
			for _, n in pairs(spec.nodes) do
				if type(n.id) == "number" and not n.alloc and n.path and #n.path >= 1 and #n.path <= depth and (n.ascendancyName or "") == "" and want(n) then list[#list + 1] = n end
			end
			table.sort(list, function(a, b) return a.id < b.id end)
			return list
		end
		local function isNotable(n) return n.type == "Notable" and not n.isOnlyWeaponSet and type(n.unlockConstraint) ~= "table" and not n.variantRequirement end
		local function isAttribute(n) return n.isAttribute end
		local function doTree()
			wear()
			local points, now = Upgrade.unspentPoints(), here()
			while points > 0 do
				local pick
				local function look(list)
					for _, n in ipairs(list) do
						local add = {}
						for _, p in ipairs(n.path) do add[p] = true end
						local v = (value(measure(CUR.sup, CUR.gear, add), CUR.sup) - now) / #n.path
						if v > 1e-4 and (not pick or v > pick.v) then pick = { n = n, v = v } end
					end
				end
				for _, depth in ipairs({ 6, 12 }) do
					if not pick and (depth == 6 or points > 6) then
						look(reachable(math.min(depth, points), isNotable))
						if outside(measure(CUR.sup, CUR.gear), CUR.sup) > 0 then look(reachable(math.min(4, points), isAttribute)) end
					end
				end
				if not pick then return end
				points = points - #pick.n.path
				setSup(CUR.sup)
				Upgrade.changeTree(nil, { pick.n.id })
				build.calcsTab:BuildOutput()
				now = here()
			end
		end
		local function mayDrop(n)
			return (n.type == "Normal" or n.type == "Notable") and num(n.allocMode) == 0 and (n.ascendancyName or "") == "" and not n.isQuestReward and n.isFreeAllocate == nil
		end
		-- Takes out the passives that give least for each point, with a little luck, so each try is another one
		local function prune(want)
			wear()
			while want > 0 do
				local now, best = here(), nil
				for _, n in pairs(spec.allocNodes) do
					if mayDrop(n) and n.depends and #n.depends <= want then
						local rem, ok = {}, true
						for _, d in ipairs(n.depends) do rem[d] = true; ok = ok and mayDrop(d) end
						if ok then
							local v = (value(measure(CUR.sup, CUR.gear, nil, rem), CUR.sup) - now) / #n.depends + math.random() * 0.004
							if not best or v > best.v then best = { v = v, n = n } end
						end
					end
				end
				if not best then return end
				want = want - #best.n.depends
				spec:DeallocNode(best.n)
				build.calcsTab:BuildOutput()
			end
		end

		-- ----- remembering a state -----
		local function snap()
			local gear = {}
			for s, m in pairs(CUR.gear) do gear[s] = { unpack(m) } end
			return { sup = { unpack(CUR.sup) }, lvl = CUR.lvl, gear = gear, tree = spec:CreateUndoState(), jewels = copyTable(spec.jewels, true) }
		end
		local function back(s)
			CUR.sup, CUR.lvl = { unpack(s.sup) }, s.lvl
			for k, m in pairs(s.gear) do CUR.gear[k] = { unpack(m) } end
			-- PoB writes into the table it restores from, so it gets a copy
			local t = copyTable(s.tree, true)
			t.hashOverrides = copyTable(s.tree.hashOverrides, true)
			spec:RestoreUndoState(t)
			spec.jewels = copyTable(s.jewels, true)
			spec:BuildAllDependsAndPaths()
			wear()
		end
		local best
		local function keep()
			local o = measure(CUR.sup, CUR.gear)
			if outside(o, CUR.sup) < 1e-6 then
				local v = worth(o)
				if not best or v > best.v + 1e-6 then best = snap(); best.v, best.dps = v, dpsOf(o) end
			end
			return best and best.dps
		end
		local function repair() PRICE = HARD; doGear() doSup() doLevel() doGear() keep() PRICE = SOFT end
		local function progress() rest(math.min(1, (os.clock() - t0) / P.sec), best and best.dps) end

		-- Leaves out what changes nothing at all, so there is less to try
		do
			local KEYS = { "TotalEHP", "ManaPerSecondCost", "ManaRegenRecovery", "Mana", "LifePerSecondCost", "LifeRegenRecovery",
				"FireResistTotal", "ColdResistTotal", "LightningResistTotal", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt" }
			local function sign(o)
				local t = { string.format("%.6g %.6g %.6g %.6g %.6g", dpsOf(o), Upgrade.measure(o).hit, Upgrade.gain(o, "Mana"), Upgrade.gain(o, "Life"), Upgrade.gain(o, "EnergyShield")) }
				for i, k in ipairs(KEYS) do t[i + 1] = string.format("%.6g", num(o[k])) end
				return table.concat(t, " ")
			end
			local none, useful = sign(measure({}, CUR.gear)), {}
			for _, s in ipairs(legal) do if lifeTaken(s.ge) > 0 or sign(measure({ s }, CUR.gear)) ~= none then useful[#useful + 1] = s end end
			legal = useful
			for _, slot in ipairs(order) do
				local worn, kept, list = {}, {}, {}
				for _, m in ipairs(CUR.gear[slot]) do worn[m] = true; if KEEP[m] then kept[#kept + 1] = m end end
				local gear = {}
				for k, m in pairs(CUR.gear) do gear[k] = m end
				gear[slot] = kept
				local plain = sign(measure(CUR.sup, gear))
				for _, m in ipairs(SLOT[slot].list) do
					local use = worn[m]
					if not use and fits(kept, m) then
						kept[#kept + 1] = m
						use = sign(measure(CUR.sup, gear)) ~= plain
						table.remove(kept)
					end
					if use then list[#list + 1] = m end
				end
				SLOT[slot].list = list
			end
		end

		-- ----- the run -----
		wear()
		keep()
		if P.seed % 3 == 2 then -- one of the three starts begins with nothing chosen
			for _, s in ipairs(order) do
				local t = {}
				for _, m in ipairs(CUR.gear[s]) do if KEEP[m] then t[#t + 1] = m end end
				CUR.gear[s] = t
			end
			CUR.sup = {}
			local stay = {}
			for id, n in pairs(spec.allocNodes) do if not mayDrop(n) then stay[id] = true end end
			W.keepNodes(stay)
			doGear() doSup() doTree()
		end
		doSup() doLevel() doTree() doGear() doSup() doLevel()
		local s = snap()
		repair()
		back(s)
		progress()
		local polish, cur = false, here()
		while os.clock() - t0 < P.sec * 0.9 do
			if not polish and os.clock() - t0 > P.sec * 0.5 then
				polish = true
				repair()
				if best then back(best) end
				PRICE = HARD
				s, cur = snap(), here()
			end
			if math.random(3) > 1 then prune(({ 4, 8, 14, 20 })[math.random(4)]) end
			local k, some = math.random(3), {}
			if #order > 0 then some = { order[math.random(#order)], order[math.random(#order)] } end
			if k % 2 == 1 then for _ = 1, 2 do if #CUR.sup > 0 then table.remove(CUR.sup, math.random(#CUR.sup)) end end end
			if k > 1 then
				for _, g in ipairs(some) do
					local m = { unpack(CUR.gear[g]) }
					for _ = 1, 2 do
						local i = math.random(math.max(1, #m))
						if m[i] and not KEEP[m[i]] then table.remove(m, i) end
					end
					CUR.gear[g] = m
				end
			end
			local function fill() if k % 2 == 1 then doSup() end doGear(some) end
			if math.random(2) == 1 then doTree() fill() else fill() doTree() end
			doLevel()
			local v = here()
			if v > cur + 1e-5 then cur = v; s = snap(); keep() else back(s) end
			progress()
		end
		if not polish then back(s) repair() end
		if not best then return { found = false } end

		-- ----- the winner, measured again by PoB's own full calculation -----
		-- Sockets come one by one, so the support that adds most damage at each point goes first
		do
			local left, list = { unpack(best.sup) }, {}
			back(best)
			while #left > 0 do
				local at, top
				for i, s in ipairs(left) do
					local with = { unpack(list) }
					with[#with + 1] = s
					local dps = dpsOf(measure(with, CUR.gear))
					if not top or dps > top then at, top = i, dps end
				end
				list[#list + 1] = table.remove(left, at)
			end
			best.sup = list
		end
		back(best)
		for _, t in ipairs(P.targets or {}) do
			if CUR.gear[t.slotName] then
				t.stats = {}
				for i, m in ipairs(CUR.gear[t.slotName]) do t.stats[i] = { hash = m.hash, line = m.line } end
				W.targetNote(t)
			end
		end
		local out = W.focus(W.mainGroup())
		if outside(out, CUR.sup) > 1e-6 or #W.unmet() > 0 then return { found = false } end
		local r = { found = true, xml = build:SaveDB("code"), targets = P.targets or {}, score = worth(out), measure = Upgrade.measure(out), supports = {}, notables = {} }
		for i, x in ipairs(CUR.sup) do r.supports[i] = { gemId = tostring(x.inst.gemId), name = x.name } end
		for id, n in pairs(spec.allocNodes) do
			if n.type == "Notable" and not n.isQuestReward then r.notables[#r.notables + 1] = { nodeId = id, name = h.stripColorCodes(n.dn or ""), ascendancy = (n.ascendancyName or "") ~= "" or nil } end
		end
		table.sort(r.notables, function(a, b) return a.name < b.name end)
		return r
	end

	-- The search as a job in slices of about 2 seconds, so a helper engine can be stopped between two of them
	local job
	function Upgrade.longFight(params)
		if params.op == "start" then
			local seconds = LENGTHS[params.length or "boss"]
			if seconds == nil then error("Unknown length: " .. tostring(params.length), 0) end
			local P = { seconds = seconds, sec = math.max(1, num(params.sec)), seed = num(params.seed), targets = params.targets }
			local now, dps, upTo = 0, nil, 0
			local co = coroutine.create(function()
				return search(P, function(share, found)
					if share then now, dps = share, found end
					if os.clock() > upTo then coroutine.yield() end
				end)
			end)
			job = function()
				upTo = os.clock() + 2
				local ok, result = coroutine.resume(co)
				if not ok then job = nil; error(result, 0) end
				if coroutine.status(co) == "dead" then job = nil; return { done = true, result = result } end
				return { done = false, progress = now, dps = dps }
			end
			return { done = false, progress = 0 }
		end
		if not job then error("No search is running.", 0) end
		return job()
	end
end
