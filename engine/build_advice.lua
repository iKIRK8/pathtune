-- PathTune: advice about the whole build. Read only: everything it tries is put back.
-- "defence": what Armour, Evasion and Energy Shield versions of the same gear would give.
-- "guide": what to take, use and wear in each act.
return function(Upgrade, h)
	local num, stripColorCodes = h.num, h.stripColorCodes
	local W = Upgrade.W

	-- ---------- Armour, Evasion or Energy Shield ----------
	local SLOTS = { "Body Armour", "Helmet", "Gloves", "Boots" }
	local KINDS = {
		{ id = "Armour", label = "Armour", flat = "to Armour", pct = "increased Armour", mods = "LocalIncreasedPhysicalDamageReductionRating", attr = "Str" },
		{ id = "Evasion", label = "Evasion", flat = "to Evasion Rating", pct = "increased Evasion Rating", mods = "LocalIncreasedEvasionRating", attr = "Dex" },
		{ id = "EnergyShield", label = "Energy Shield", flat = "to maximum Energy Shield", pct = "increased Energy Shield", mods = "LocalIncreasedEnergyShield", attr = "Int" },
	}
	-- How PoB 2 writes the modifiers that count for the item they are on
	local FLAT = { ["to Armour"] = "Armour", ["to Evasion Rating"] = "Evasion", ["to maximum Energy Shield"] = "EnergyShield" }
	local PCT = { ["increased Armour"] = true, ["increased Evasion Rating"] = true, ["increased Energy Shield"] = true, ["increased Armour and Evasion"] = true,
		["increased Armour and Energy Shield"] = true, ["increased Evasion and Energy Shield"] = true, ["increased Armour, Evasion and Energy Shield"] = true }
	local HYBRID = { "LocalBaseArmourAndEvasionRating", "LocalBaseArmourAndEnergyShield", "LocalBaseEvasionRatingAndEnergyShield" }

	-- The range of one tier. A modifier with two defences has two lines, so `word` says which one is meant.
	local function tierRange(id, word)
		local m = data.itemMods.Item[id]
		for i = 1, m and #m or 0 do
			local lo, hi, what = m[i]:match("^%+%((%d+)%-(%d+)%) (.+)$")
			if lo and what == word then return tonumber(lo), tonumber(hi) end
		end
	end
	-- The same tier and the same roll of the same kind of modifier for another defence
	local function sameTier(value, word, families, to)
		local best
		for _, fam in ipairs(families) do
			for tier = 1, 13 do
				local lo, hi = tierRange(fam .. tier, word)
				local newLo, newHi = tierRange(to.mods .. tier, to.flat)
				if lo and newLo then
					-- Quality and corruption can push a value out of every range, so the nearest tier counts
					local off = value < lo and lo - value or value > hi and value - hi or 0
					if not best or off < best.off then
						best = { off = off, value = newLo + (newHi - newLo) * math.max(0, math.min(1, (value - lo) / math.max(1, hi - lo))) }
					end
				end
			end
		end
		return best and math.floor(best.value + 0.5)
	end

	local function baseFor(item, to)
		local level, best = num(item.base.req and item.base.req.level), nil
		for _, b in pairs(data.itemBases) do
			local a = b.armour
			if b.type == item.base.type and a and num(a[to.id]) > 0 and not b.hidden and not (b.tags and b.tags.not_for_sale) and (b.name or "") ~= "" and not b.name:find("^Rune%a+ed ")
				and num(b.req and b.req.level) <= level then
				local pure = true
				for _, k in ipairs(KINDS) do if k ~= to and num(a[k.id]) > 0 then pure = false end end
				if pure and num(a.Ward) == 0 and (not best or num(a[to.id]) > num(best.armour[to.id]) or (num(a[to.id]) == num(best.armour[to.id]) and b.name < best.name)) then best = b end
			end
		end
		return best
	end

	-- The same rare item for another defence: same level of base, same tiers and rolls, everything else unchanged
	local function convert(item, to)
		local base = baseFor(item, to)
		if not base then return nil end
		local lines, flats = {}, 0
		for line in item:BuildRaw():gmatch("[^\n]+") do
			local word = line:match("%+[%d%(%)%-%.]+ (to .+)$")
			if word and FLAT[word] then flats = flats + 1 end
			lines[#lines + 1] = line
		end
		local out, done = {}, false
		for _, line in ipairs(lines) do
			local prefix, rest = line:match("^(%b{}.-)([^{}]*)$")
			prefix, rest = prefix or "", rest or line
			local value, word = rest:match("^%+([%d%(%)%-%.]+) (to .+)$")
			local pct, kind = rest:match("^([%d%(%)%-%.]+%%) (increased .+)$")
			if line:find("^Armour: ") or line:find("^Evasion: ") or line:find("^Energy Shield: ") or line:find("^Base Type Id: ")
				or line == "Crafted: true" or line:find("^Prefix: ") or line:find("^Suffix: ") then
				-- worked out again from the new base. A crafted item also lists its modifiers by name, and those are the old defence's.
			elseif line == item.baseName then
				out[#out + 1] = base.name
			elseif value and FLAT[word] then
				local lo, hi = value:match("^%((%d+)%-(%d+)%)$")
				local v = lo and (tonumber(lo) + tonumber(hi)) / 2 or tonumber(value)
				local two = flats > 1
				if v and not (two and done) then
					local own
					for _, k in ipairs(KINDS) do if k.flat == word then own = k.mods end end
					local new = sameTier(v, word, two and HYBRID or { own }, to)
					if new then out[#out + 1] = "+" .. new .. " " .. to.flat end
				end
				done = true
			elseif pct and PCT[kind] then
				out[#out + 1] = prefix .. pct .. " " .. to.pct
			else
				out[#out + 1] = line
			end
		end
		return new("Item"):Item(table.concat(out, "\n"))
	end

	-- Runs work() with other items in these slots, and always puts the player's own back
	local function wearing(swap, work)
		local items, saved = build.itemsTab.items, {}
		local ok, res = pcall(function()
			for slot, item in pairs(swap) do
				local id = num(build.itemsTab.slots[slot].selItemId)
				saved[id] = items[id]
				item.id = id
				items[id] = item
			end
			build.calcsTab:BuildOutput()
			return work()
		end)
		for id, item in pairs(saved) do items[id] = item end
		build.calcsTab:BuildOutput()
		if not ok then error(res, 0) end
		return res
	end

	local function numbers(out)
		local m = Upgrade.measure(out)
		m.life, m.armour, m.evasion, m.energyShield = num(out.Life), num(out.Armour), num(out.Evasion), num(out.EnergyShield)
		return m
	end

	local ROUNDS = 2
	-- Passives for the gear worn now: no new points, only swaps that make the build harder to kill
	local function betterPassives(refunds, round, take, back)
		local plan = refunds > 0 and Upgrade.treePlans({ goal = "survive", points = 0, refunds = math.min(8, refunds) }).plans[1]
		if not plan then return numbers(build.calcsTab.mainOutput) end
		return Upgrade.withTree(plan.apply.refunds, plan.apply.adds, function()
			for _, n in ipairs(plan.add) do take[n.nodeId] = n end
			for _, n in ipairs(plan.remove) do back[n.nodeId] = n end
			if round < ROUNDS then return betterPassives(refunds - #plan.remove, round + 1, take, back) end
			return numbers(build.calcsTab.mainOutput)
		end)
	end

	local function defence(params)
		local refunds = math.max(0, math.min(16, math.floor(tonumber(params.refunds) or 8)))
		local worn, total, res = {}, {}, { kept = {}, versions = {}, refunds = refunds }
		for _, slot in ipairs(SLOTS) do
			local ctrl = build.itemsTab.slots[slot]
			local item = ctrl and num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
			if item and item.base and item.base.armour then
				for _, k in ipairs(KINDS) do total[k.id] = num(total[k.id]) + num(item.armourData and item.armourData[k.id]) end
				if item.rarity == "RARE" or item.rarity == "MAGIC" then worn[#worn + 1] = { slot = slot, item = item }
				else res.kept[#res.kept + 1] = stripColorCodes(item.title or item.name or slot) end
			end
		end
		if #worn == 0 then
			res.emptyReason = "Wear at least one rare or magic body armour, helmet, gloves or boots first. Unique items cannot be compared this way."
			return res
		end
		-- Energy Shield numbers are smaller by nature, so each defence is weighed against the best base of its own kind
		local now, most
		for _, k in ipairs(KINDS) do
			local share = 0
			for _, w in ipairs(worn) do
				local b = baseFor(w.item, k)
				if b then share = share + num(w.item.base.armour[k.id]) / num(b.armour[k.id]) end
			end
			if not most or share > most then now, most = k, share end
		end
		res.now = now.id
		local own = build.calcsTab.mainOutput
		for _, k in ipairs(KINDS) do
			local swap, pieces = {}, {}
			for _, w in ipairs(worn) do
				local a, pure = w.item.base.armour, k == now
				for _, o in ipairs(KINDS) do if o ~= k and num(a[o.id]) > 0 then pure = false end end
				-- Staying means keeping your own gear, mixed pieces included
				if k ~= now and not (pure and num(a[k.id]) > 0) then
					local item = convert(w.item, k)
					if item and item.base then
						swap[w.slot] = item
						pieces[#pieces + 1] = { slotName = w.slot, baseName = item.baseName }
					end
				end
			end
			if k == now or #pieces > 0 then
				local v = { id = k.id, label = k.label, stay = k == now, pieces = pieces, short = {}, take = {}, back = {} }
				wearing(swap, function()
					local out = build.calcsTab.mainOutput
					v.gear = numbers(out)
					for _, a in ipairs(W.ATTRS) do
						local gap = num(out["Req" .. a[1]]) - num(out[a[1]])
						if gap > 0 and gap > num(own["Req" .. a[1]]) - num(own[a[1]]) then v.short[#v.short + 1] = { attribute = a[2], missing = math.ceil(gap) } end
					end
					for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
						if num(out[e .. "Resist"]) < num(own[e .. "Resist"]) then v.lostResist = true end
					end
					local take, back = {}, {}
					v.full = betterPassives(refunds, 1, take, back)
					for id, n in pairs(take) do if not back[id] then v.take[#v.take + 1] = n end end
					for id, n in pairs(back) do if not take[id] then v.back[#v.back + 1] = n end end
					for _, list in ipairs({ v.take, v.back }) do table.sort(list, function(x, y) return x.nodeId < y.nodeId end) end
				end)
				res.versions[#res.versions + 1] = v
			end
		end
		local stay
		for _, v in ipairs(res.versions) do if v.stay then stay = v end end
		local best, top = stay, 0
		for _, v in ipairs(res.versions) do
			v.score = Upgrade.score("survive", stay.full, v.full)
			if v.score > top then best, top = v, v.score end
		end
		-- Buying new gear has to be worth it
		res.best = top >= 10 and best.id or stay.id
		res.close = top >= 10 and top < 20
		return res
	end

	-- ---------- the build act by act ----------
	-- Act levels and quest points are PoB 2's own (build.acts). Gem and item levels come from the game data.
	local function guide(params)
		local stages = W.markedStages()
		local last = stages[#stages]
		if not (last and last.final and #stages > 1) then stages, last = {}, nil end
		local acts, level = build.acts or {}, last and last.level or num(build.characterLevel)
		local res = { level = num(build.characterLevel), acts = {}, stages = last ~= nil }
		for i, act in ipairs(acts) do
			res.acts[i] = { name = i < #acts and "Act " .. i or "Endgame", from = act.level, to = acts[i + 1] and acts[i + 1].level - 1 or 100,
				passives = {}, skills = {}, supports = {}, items = {}, stages = {} }
		end
		local function at(l) return res.acts[W.act(l)] end

		local final = last or { lo = { specId = build.treeTab.activeSpec }, level = level, order = table.concat(W.passiveOrder(tostring(params.goal or "balanced")), ",") }
		local small = 0
		local order = W.orderOf(final)
		for i, x in ipairs(order) do
			small = small + 1
			if x.node.type ~= "Normal" or i == #order then
				local list = at(x.level).passives
				list[#list + 1] = { nodeId = x.node.id, name = x.node.type ~= "Normal" and stripColorCodes(x.node.dn or x.node.name or x.node.type) or "Small passives", type = x.node.type, points = small, level = x.level }
				small = 0
			end
		end

		local groups = last and build.skillsTab.skillSets[last.lo.skillSetId].socketGroupList or build.skillsTab.socketGroupList
		local mainIndex = last and num(build.configTab.configSets[last.lo.configSetId].input[W.MAIN]) or build.mainSocketGroup
		local seen = {}
		for gi, grp in ipairs(groups) do
			local skill
			for _, g in ipairs(W.ownGems(grp)) do
				local gd, name = g.data, stripColorCodes(g.data.name)
				if not g.support then
					skill = skill or name
					local first = (gd.grantedEffect.levels or {})[math.max(1, num(gd.Tier))]
					local from = math.max(1, num(first and first.levelRequirement))
					if gi == mainIndex and not res.main then res.main = { name = name, level = from } end
					if not seen[name] then
						seen[name] = true
						local list = at(from).skills
						list[#list + 1] = { name = name, gemId = gd.id, level = from, main = gi == mainIndex }
					end
				end
			end
			for _, g in ipairs(W.ownGems(grp)) do
				if g.support and skill then
					local lineage = (g.data.tags and g.data.tags.lineage) == true
					-- Lineage supports have no set level: they are rare finds, so they go last
					local from = not lineage and W.SUPPORT_LEVEL[num(g.data.Tier)] or acts[#acts].level
					local list = at(from).supports
					list[#list + 1] = { name = stripColorCodes(g.data.name), gemId = g.data.id, skill = skill, level = from, lineage = lineage or nil }
				end
			end
		end

		local set = build.itemsTab.itemSets[last and last.lo.itemSetId or build.itemsTab.activeItemSetId] or {}
		for _, ctrl in ipairs(build.itemsTab.orderedSlots) do
			local id = not ctrl.nodeId and not ctrl.slotName:find("Swap") and type(set[ctrl.slotName]) == "table" and num(set[ctrl.slotName].selItemId) or 0
			local item = id > 0 and build.itemsTab.items[id]
			if item then
				local from = math.max(1, num(item.requirements and item.requirements.level))
				local list = at(from).items
				list[#list + 1] = { slotName = ctrl.slotName, name = stripColorCodes(item.title or item.name or item.baseName or ctrl.slotName), level = from }
			end
		end

		for _, st in ipairs(stages) do
			if not st.final then
				local input = build.configTab.configSets[st.lo.configSetId].input
				local grp = build.skillsTab.skillSets[st.lo.skillSetId].socketGroupList[num(input[W.MAIN])]
				local skill
				for _, g in ipairs(grp and W.ownGems(grp) or {}) do if not g.support then skill = skill or stripColorCodes(g.data.name) end end
				local list = at(st.level).stages
				list[#list + 1] = { name = stripColorCodes(st.raw), raw = st.raw, level = st.level, skill = skill }
			end
		end
		for _, a in ipairs(res.acts) do
			for _, key in ipairs({ "skills", "supports", "items" }) do
				local place = {}
				for i, x in ipairs(a[key]) do place[x] = i end
				table.sort(a[key], function(x, y) if x.level ~= y.level then return x.level < y.level end return place[x] < place[y] end)
			end
		end
		return res
	end

	function Upgrade.buildAdvice(params)
		if params.mode == "guide" then return guide(params) end
		if params.mode == "defence" then return defence(params) end
		error("Unknown build_advice mode: " .. tostring(params.mode))
	end
end
