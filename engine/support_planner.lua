-- Optimize Supports (2.1): what each gem needs and costs, and which supports the build can pay for.
-- Loaded by pathtune_worker.lua. Adds functions to its `Upgrade` table. Names no gem and no class.
return function(Upgrade, h)
	local num = h.num

	-- ---------- reviewed labels (engine/gem_classes.json, made by engine/gem_review) ----------
	local labels, leadsTo
	local function readJson(name)
		local f = assert(io.open(h.dir .. name, "rb"), "Missing file: " .. name)
		local text = f:read("*a")
		f:close()
		return (assert(h.dkjson.decode(text), "Could not read " .. name))
	end
	local function loadLabels()
		if labels then return end
		labels = {}
		for _, o in ipairs(readJson("gem_classes.json")) do labels[o.id] = o end
		leadsTo = readJson("gem_links.json")
	end
	function Upgrade.label(gemId)
		loadLabels()
		return labels[gemId]
	end

	-- Everything these states can lead to
	local function reaches(gives)
		local can, todo = {}, { unpack(gives) }
		while #todo > 0 do
			local g = table.remove(todo)
			if not can[g] then
				can[g] = true
				for _, x in ipairs(leadsTo[g] or {}) do todo[#todo + 1] = x end
			end
		end
		return can
	end

	-- Do these skills together cause what the support waits for? Never pass the supported skill itself when the state must come from another one.
	function Upgrade.feeds(giverIds, supportId)
		local s = Upgrade.label(supportId)
		if not s or #s.needs_state == 0 then return false end
		local gives = {}
		for _, id in ipairs(giverIds) do
			for _, g in ipairs((Upgrade.label(id) or {}).gives or {}) do gives[#gives + 1] = g end
		end
		local can, one = reaches(gives), false
		for _, n in ipairs(s.needs_state) do one = one or can[n.state] == true end
		for _, st in ipairs(s.also_state or {}) do one = one and can[st] == true end
		return one
	end

	local function fits(choice, ge)
		for w in choice:gmatch("%S+") do
			local weapon, ok = w:match("^weapon:(.+)$"), false
			if weapon then
				for t in pairs(ge.weaponTypes or {}) do ok = ok or t:find(weapon, 1, true) ~= nil end
			elseif w:sub(1, 1) == "!" then
				ok = not (ge.skillTypes or {})[SkillType[w:sub(2)]]
			else
				ok = (ge.skillTypes or {})[SkillType[w]] == true
			end
			if not ok then return false end
		end
		return true
	end
	-- For each kind of skill this skill needs beside it: which of `others` (granted effects) are that kind. Nil when it needs none.
	function Upgrade.partnersFor(gemId, others)
		local reqs = (Upgrade.label(gemId) or {}).partner
		if not reqs then return nil end
		local out = {}
		for i, req in ipairs(reqs) do
			out[i] = {}
			for _, ge in ipairs(others) do
				-- an always-on skill, such as a Herald, is never one you use
				if not (ge.skillTypes or {})[SkillType.HasReservation] then
					for _, choice in ipairs(req) do
						if fits(choice, ge) then out[i][#out[i] + 1] = ge.name break end
					end
				end
			end
		end
		return out
	end

	-- ---------- the text every label was made from (release gate) ----------
	function Upgrade.gemText()
		local typeName, out = {}, {}
		-- two names can share one number; always take the shortest, so the text stays comparable
		for k, v in pairs(SkillType) do if not typeName[v] or #k < #typeName[v] then typeName[v] = k end end
		local function names(list) for i, t in ipairs(list) do list[i] = typeName[t] or tostring(t) end return list end
		for id, g in pairs(data.gems) do
			local ge = g.grantedEffect
			if ge and Upgrade.gemExists(g) then
				local stats, lines = Upgrade.supportStats(ge)
				local lv = ge.levels and ge.levels[1] or {}
				local types, sk, parts, extra = {}, {}, {}, {}
				for t in pairs(ge.skillTypes or {}) do types[#types + 1] = t end
				names(types)
				table.sort(types)
				for k, v in pairs(stats) do sk[#sk + 1] = k .. "=" .. tostring(v) end
				table.sort(sk)
				for i, s in ipairs(ge.statSets or {}) do parts[i] = s.label or "" end
				for _, x in ipairs(g.additionalGrantedEffects or {}) do
					extra[#extra + 1] = { x.name or "", x.description or "", table.concat(select(2, Upgrade.supportStats(x)), "; ") }
				end
				out[#out + 1] = { id = id, name = g.name, support = ge.support and true or false, lineage = g.tags and g.tags.lineage and true or false,
					desc = ge.description or "", lines = lines, types = types, req = names({ unpack(ge.requireSkillTypes or {}) }), cooldown = lv.cooldown,
					cost = lv.cost, reserve = lv.spiritReservationFlat, castTime = ge.castTime, stats = sk, parts = parts, extra = extra,
					tags = g.tagString or "", tier = g.Tier,
					cost_mult = ge.support and num(lv.manaMultiplier) ~= 0 and lv.manaMultiplier or nil,
					reserve_mult = ge.support and num(lv.reservationMultiplier) ~= 0 and lv.reservationMultiplier or nil }
			end
		end
		return { gems = out }
	end

	-- For tests: gem names in, links out
	function Upgrade.gemLinks(params)
		local function byName(n, support)
			for id, g in pairs(data.gems) do
				if g.name == n and g.grantedEffect and (g.grantedEffect.support == true) == support and Upgrade.gemExists(g) then return id, g.grantedEffect end
			end
			error("No gem named " .. tostring(n), 0)
		end
		local ids, effects = {}, {}
		for i, n in ipairs(params.skills or {}) do ids[i], effects[i] = byName(n, false) end
		return {
			feeds = params.support and Upgrade.feeds(ids, (byName(params.support, true))) or nil,
			partners = params.skill and Upgrade.partnersFor((byName(params.skill, false)), effects) or nil,
		}
	end
end
