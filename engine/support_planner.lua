-- Optimize Supports (2.1): what each gem needs and costs, and which supports the build can pay for.
-- Loaded by pathtune_worker.lua. Adds functions to its `Upgrade` table. Names no gem and no class.
return function(Upgrade, h)
	local num, stripColorCodes = h.num, h.stripColorCodes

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

	-- ---------- game text -> rows { res, dir, n, per }. PoB skips Rage and Glory income, so both are read from the text ----------
	local function lower(t) return ((t or ""):lower():gsub("%s+", " ")) end
	local RULES = {
		{ "gain ([%d%.]+) rage on melee hit", "rage", "gives", "melee hit" },
		{ "grant ([%d%.]+) rage on melee hit", "rage", "gives", "melee hit" },
		{ "grant ([%d%.]+) rage on hit", "rage", "gives", "hit" },
		{ "gain ([%d%.]+) rage on hit", "rage", "gives", "hit" },
		{ "gain ([%d%.]+) rage when hit", "rage", "gives", "being hit" },
		{ "regenerate ([%d%.]+) rage per second", "rage", "gives", "second" },
		{ "grant ([%d%.]+) rage per", "rage", "gives", "warcry" },
		{ "gain ([%d%.]+) rage when", "rage", "gives", "event" },
		{ "spend ([%d%.]+) rage", "rage", "uses", "use" },
		{ "require ([%d%.]+) glory to use", "glory", "uses", "use" },
		{ "glory equal to ([%d%.]+)%% of life spent on other skills", "glory", "gives", "other life" },
		{ "generate ([%d%.]+)%% of monster power as glory when you hit", "glory", "gives", "power hit" },
		{ "generate ([%d%.]+) glory when you kill", "glory", "gives", "kill" },
		{ "generate ([%d%.]+) glory when you warcry", "glory", "gives", "warcry" },
		{ "generate ([%d%.]+) glory when hit", "glory", "gives", "being hit" },
		{ "generate ([%d%.]+) glory every ([%d%.]+) seconds", "glory", "gives", "second" },
		{ "gain ([%d%.]+) glory every ([%d%.]+) seconds for each rare", "glory", "gives", "boss second" },
	}
	-- Lines that change the size of the pool or the strength of the bonus, not the income
	local QUIET = { "maximum rage", "every rage", "every %d+ rage", "rage effect", "loss of rage", "rage loss", "per rage" }
	local UNCONDITIONAL = { kill = true, event = true, ["power hit"] = true, ["being hit"] = true, second = true, ["boss second"] = true }
	local function read(line)
		local t = lower(line)
		for _, r in ipairs(RULES) do
			local a, b, n, every = t:find(r[1])
			if a then
				local rest = t:sub(b + 1):gsub("^[%s%.,;]+", "")
				local cond = (UNCONDITIONAL[r[4]] or r[3] == "uses") and "" or rest
				if t:find("^bonded:") then cond = "bonded rune" end
				return { res = r[2], dir = r[3], n = tonumber(n) / (tonumber(every) or 1), per = r[4], cond = cond ~= "" and cond or nil, line = line }
			end
		end
		for _, res in ipairs({ "rage", "glory" }) do
			if t:find("%f[%a]" .. res .. "%f[%A]") then
				for _, q in ipairs(QUIET) do if t:find(q) then return nil end end
				return { res = res, unread = true, line = line }
			end
		end
	end
	function Upgrade.resourceRows(ge)
		local rows = {}
		for _, l in ipairs(select(2, Upgrade.supportStats(ge))) do rows[#rows + 1] = read(l) end
		return rows
	end
	local function buildRows()
		local rows = {}
		local function add(src, line)
			local r = read(line)
			if r then r.src = src rows[#rows + 1] = r end
		end
		for name, slot in pairs(build.itemsTab.slots) do
			local it = build.itemsTab.items[slot.selItemId]
			if it and (not slot.nodeId or build.spec.allocNodes[slot.nodeId]) then
				for _, k in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
					for _, m in ipairs(it[k] or {}) do add(it.title or it.name or name, m.line) end
				end
			end
		end
		for _, n in pairs(build.spec.allocNodes) do
			for _, l in ipairs(n.sd or {}) do add(n.dn, l) end
		end
		return rows
	end

	-- ---------- damage PoB leaves out because its condition is off ----------
	local TYPES = { attack = 1, melee = 1, physical = 1, elemental = 1, fire = 1, cold = 1, lightning = 1, chaos = 1, spell = 1, area = 1, projectile = 1 }
	-- "N% more Damage ..." lines of a support: { mod = text PoB can apply, line, n, size }, the largest first
	function Upgrade.promises(ge)
		local out, lines = {}, select(2, Upgrade.supportStats(ge))
		local all = lower(table.concat(lines, "; "))
		for _, l in ipairs(lines) do
			local n, kind, rest = lower(l):match("([%d%.]+)%% more ([%a ]-)%s*damage(.*)")
			local ok, words = n ~= nil, {}
			for w in (kind or ""):gmatch("%a+") do
				ok = ok and TYPES[w] ~= nil
				words[#words + 1] = w:sub(1, 1):upper() .. w:sub(2) .. " "
			end
			if ok then
				n = tonumber(n)
				local size = n
				if rest:find("^ with hits for each") or rest:find("^ for each") or rest:find("^ per ") or rest:find("^ every ") then
					local combo = all:find("per combo") and tonumber(all:match("up to (%d+) combo"))
					size = tonumber(rest:match("up to ([%d%.]+)%%")) or (combo and n * combo) or n
				end
				out[#out + 1] = { mod = string.format("%g%% more %sDamage", size, table.concat(words)), line = l, n = n, size = size }
			end
		end
		table.sort(out, function(a, b) return a.size > b.size end)
		return out
	end
	-- Adds bonus lines for the time of one measurement, next to the player's own custom lines
	function Upgrade.withMod(mod, fn)
		local tab = build.configTab
		local set = tab.configSets[tab.activeConfigSetId]
		local had = set.customModsList
		local list = {}
		for i, b in ipairs(had or {}) do list[i] = b end
		list[#list + 1] = { title = "test", enabled = true, text = mod }
		set.customModsList = list
		tab:BuildModList()
		local ok, a, b = pcall(fn)
		set.customModsList = had
		tab:BuildModList()
		if not ok then error(a, 0) end
		return a, b
	end

	-- ---------- one skill, measured ----------
	local QUICK = 12 -- seconds. Our choice for "refills within reason during a fight"
	local NONSTOP = 999
	local MAX_SUPPORTS, MAX_GEMS = 5, 6
	local STATES = { shock = "ShockChance", ignite = "IgniteChance", bleed = "BleedChance", poison = "PoisonChance", chill = "ChillChance",
		freeze = "FreezeBuildupAvg", electrocute = "ElectrocuteBuildupAvg", critical_hit = "CritChance" }

	local function effectOf(gm) return gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect) end
	local function isSupport(gm) local ge = effectOf(gm) return ge ~= nil and ge.support == true end
	local function nameOf(gm) return stripColorCodes(gm.nameSpec or (gm.gemData and gm.gemData.name) or "Gem") end
	local function isLineage(gd) return (gd and gd.tags and gd.tags.lineage) == true end

	local function facts(out, act)
		local t = act.skillTypes
		local f = { dps = h.dpsOf(out), speed = num(out.Speed), hitChance = num(out.HitChance) / 100, ehp = num(out.TotalEHP),
			mana = num(out.ManaCost), life = num(out.LifeCost), manaS = num(out.ManaPerSecondCost), lifeS = num(out.LifePerSecondCost),
			manaPool = num(out.ManaUnreserved) > 0 and num(out.ManaUnreserved) or num(out.Mana),
			-- Life is only spent down to Low Life, never to zero
			lifePool = math.max(0, (num(out.LifeUnreserved) > 0 and num(out.LifeUnreserved) or num(out.Life)) - 0.35 * num(out.Life)),
			manaReg = num(out.ManaRegenRecovery), manaLeech = num(out.ManaLeechGainRate), lifeReg = num(out.LifeRegenRecovery), lifeLeech = num(out.LifeLeechGainRate),
			maxRage = num(out.MaximumRage), rage = num(out.Rage), states = {} }
		for st, key in pairs(STATES) do f.states[st] = num(out[key]) end
		f.held = t[SkillType.Channel] and (f.manaS > 0 or f.lifeS > 0) and f.mana + f.life == 0 or false
		local function lasts(pool, spend, back) return spend > back + 0.001 and pool / (spend - back) or NONSTOP end
		f.lull = math.min(NONSTOP, lasts(f.manaPool, f.manaS, f.manaReg), lasts(f.lifePool, f.lifeS, f.lifeReg))
		f.hold = math.min(NONSTOP, lasts(f.manaPool, f.manaS, f.manaReg + f.manaLeech), lasts(f.lifePool, f.lifeS, f.lifeReg + f.lifeLeech))
		return f
	end

	-- The full calculation, with group gi as the main skill
	local function calculate(gi)
		local keep = build.mainSocketGroup
		build.mainSocketGroup = gi
		local ok, env = pcall(build.calcsTab.calcs.buildOutput, build, "MAIN")
		build.mainSocketGroup = keep
		if not ok then return nil end
		return env.player.output, env.player.mainSkill, env
	end
	-- PoB's own fast calculator for many supports in a row. It gets attribute requirements wrong, so a winner gets the full calculation too.
	local FAST = { nodeAlloc = true, requirementsItems = true, skipEHP = true }
	local function fastCalc(T)
		local keep = build.mainSocketGroup
		build.mainSocketGroup = T.gi
		local ok, fn = pcall(build.calcsTab.calcs.getMiscCalculator, build)
		build.mainSocketGroup = keep
		if not ok then error("This skill could not be calculated.", 0) end
		return function()
			build.mainSocketGroup = T.gi
			local good, out = pcall(fn, nil, false, FAST)
			build.mainSocketGroup = keep
			return good and facts(out, T.act) or nil
		end
	end

	-- A gem that is in the skill now keeps its place, its level and its quality
	local function currentGems(grp)
		local list = {}
		for i, gm in ipairs(grp.gemList) do
			local ge = isSupport(gm) and effectOf(gm)
			if ge then
				local gd = gm.gemData or {}
				list[#list + 1] = { index = i, id = gm.gemId or gd.id, name = nameOf(gm), ge = ge, data = gd, inst = gm, lineage = isLineage(gd), off = gm.enabled == false, now = true }
			end
		end
		return list
	end
	-- Where each gem goes: kept gems stay, new gems take the free places, left over gems go
	local function arrange(T, list)
		local stay, new, gems, apply, remove = {}, {}, {}, {}, {}
		for _, c in ipairs(list) do
			if c.index then stay[c.index] = c else new[#new + 1] = c end
		end
		for i, gm in ipairs(T.gems) do
			if not isSupport(gm) or stay[i] then
				gems[i] = gm
			elseif #new > 0 then
				local c = table.remove(new, 1)
				gems[i] = c.inst
				apply[#apply + 1] = { gemIndex = i, gemId = c.id, level = c.inst.level, quality = c.inst.quality }
			else
				gems[i] = false
				remove[#remove + 1] = i
			end
		end
		for _, c in ipairs(new) do
			gems[#gems + 1] = c.inst
			apply[#apply + 1] = { gemIndex = #gems, gemId = c.id, level = c.inst.level, quality = c.inst.quality }
		end
		local out = {}
		for _, gm in ipairs(gems) do if gm then out[#out + 1] = gm end end
		return out, apply, remove
	end
	local function put(T, list)
		T.grp.gemList = arrange(T, list)
		build.skillsTab:ProcessSocketGroup(T.grp)
	end
	local function familyIn(list, c, skip)
		for _, x in ipairs(list) do
			if x ~= skip and (x.id == c.id or Upgrade.sameFamily(x.ge, c.ge)) then return true end
		end
		return false
	end
	local function fitsSkill(ge, act)
		local ok, y = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, act)
		return ok and y and true or false
	end

	-- ---------- what the whole build has ----------
	local function survey()
		local ctx = { main = build.mainSocketGroup, skills = {}, byGroup = {}, rows = buildRows() }
		for gi, grp in ipairs(build.skillsTab.socketGroupList) do
			if grp.enabled ~= false and not grp.source then
				local out, act = calculate(gi)
				if act and act.socketGroup == grp then
					local src = act.activeEffect.srcInstance
					local T = { gi = gi, grp = grp, gems = grp.gemList, act = act, ge = act.activeEffect.grantedEffect, src = src }
					T.name = stripColorCodes(T.ge.name or grp.label or "Skill")
					T.id = src and src.gemId or (src and src.gemData and src.gemData.id)
					-- Some skills open on a part that deals no damage, so the part that does is measured
					if h.dpsOf(out) <= 0 and src and #(T.ge.statSets or {}) > 1 then
						local keep = src.statSet
						for i, set in ipairs(T.ge.statSets) do
							src.statSet = { index = i, [T.ge.id] = i }
							local o, a = calculate(gi)
							if o and a and a.socketGroup == grp and h.dpsOf(o) > h.dpsOf(out) then out, act, T.part, keep = o, a, set.label, src.statSet end
						end
						src.statSet = keep
						T.act = act
					end
					T.out, T.now, T.current = out, facts(out, act), currentGems(grp)
					T.actives = #grp.gemList - #T.current
					ctx.skills[#ctx.skills + 1] = T
					ctx.byGroup[gi] = T
				end
			end
		end
		ctx.mainSkill = ctx.byGroup[ctx.main]
		return ctx
	end
	-- The game counts one hit every 0.5 seconds for Rage, and for Glory on one monster
	local function hitsThatCount(f) return math.min(2, f.speed * f.hitChance) end

	local function rageIncome(ctx)
		local M = ctx.mainSkill
		local r = { perSec = 0, sources = {}, unsure = {}, others = {}, max = M and M.now.maxRage or 0 }
		local function add(row, src)
			if row.res ~= "rage" or row.dir == "uses" then return end
			local t = M and M.act.skillTypes or {}
			local works = (row.per == "melee hit" and t[SkillType.Melee] and t[SkillType.Attack]) or (row.per == "hit" and t[SkillType.Attack])
			local text = src .. ": " .. row.line
			if works and not row.cond and M.now.dps > 0 then
				r.perSec = r.perSec + row.n * hitsThatCount(M.now)
				r.sources[#r.sources + 1] = text
			elseif row.dir == "gives" and row.per == "second" and not row.cond then
				r.perSec = r.perSec + row.n
				r.sources[#r.sources + 1] = text
			else
				r.unsure[#r.unsure + 1] = text
			end
		end
		for _, row in ipairs(ctx.rows) do add(row, row.src) end
		for _, T in ipairs(ctx.skills) do
			for _, c in ipairs(currentGems(T.grp)) do
				for _, row in ipairs(not c.off and Upgrade.resourceRows(c.ge) or {}) do
					if T == M then
						add(row, c.name)
					elseif row.res == "rage" and row.dir == "gives" then
						r.others[#r.others + 1] = string.format("%s on %s: %s", c.name, T.name, row.line)
					end
				end
			end
		end
		r.steady = math.min(r.max, math.floor(r.perSec * QUICK))
		r.covered = r.perSec > 0 or #r.others > 0
		r.set = M and M.now.rage or 0
		return r
	end

	-- How skill T can fill the Glory a support asks for. A skill never fills its own Glory while it is in use.
	local function gloryIncome(ctx, T, rows)
		local g = { perSec = 0, perRound = 0, parts = {} }
		for _, set in ipairs({ rows, ctx.rows }) do
			for _, r in ipairs(set) do
				if r.res == "glory" then
					if r.unread or r.cond then
						g.unread = r.line
					elseif r.dir == "gives" and r.per == "other life" then
						for _, S in ipairs(ctx.skills) do
							if S ~= T then
								local f = S.live or S.now
								if S.gi == ctx.main and f.lifeS > 0 then
									g.perSec = g.perSec + r.n / 100 * f.lifeS
									g.parts[#g.parts + 1] = string.format("%s spends %.0f Life a second, which gives %.1f Glory.", S.name, f.lifeS, r.n / 100 * f.lifeS)
								elseif f.life > 0 or f.lifeS > 0 then
									local life = f.life > 0 and f.life or f.lifeS
									g.perRound = g.perRound + r.n / 100 * life
									g.parts[#g.parts + 1] = string.format("%s spends %.0f Life %s, which gives %.1f Glory.", S.name, life, f.life > 0 and "a use" or "a second", r.n / 100 * life)
								end
							end
						end
					elseif r.dir == "gives" and r.per == "second" then
						g.perSec = g.perSec + r.n
						g.parts[#g.parts + 1] = r.line .. "."
					elseif r.dir == "gives" and r.per == "power hit" and T.gi ~= ctx.main and ctx.power > 0 and ctx.mainSkill and ctx.mainSkill.act.skillTypes[SkillType.Attack] then
						local n = r.n / 100 * ctx.power * hitsThatCount(ctx.mainSkill.now)
						g.perSec = g.perSec + n
						g.parts[#g.parts + 1] = string.format("%s gives about %.1f Glory a second on a boss. Weak monsters give much less.", ctx.mainSkill.name, n)
					elseif r.dir == "gives" then
						g.unread = r.line
					end
				end
			end
		end
		return g
	end

	-- ---------- does this build meet what a support asks for? ----------
	local READY, CLOSE, SOMETIMES, CANT, NOFIT = "Ready", "Close", "Sometimes", "Can't tell", "Not a fit"
	local function otherSkill(ctx, T, ...)
		for _, S in ipairs(ctx.skills) do
			local all = S ~= T
			for _, t in ipairs({ ... }) do all = all and S.act.skillTypes[t] end
			if all then return S.name end
		end
	end
	-- Conditions the text gives a number or a clear word for. The first match wins.
	local CONDITIONS = {
		{ "moving at least ([%d%.]+) metres", function(_, T, m)
			if T.act.skillTypes[SkillType.Movement] and T.act.skillTypes[SkillType.UsableWhileMoving] then return READY, "This skill carries you, so " .. m .. " metres is quick." end
			return NOFIT, "This skill does not carry you " .. m .. " metres."
		end },
		{ "second spent channelling", function(_, T)
			if T.act.skillTypes[SkillType.Channel] then return READY, "Builds up while you hold the skill." end
			return NOFIT, "This is not a skill you hold."
		end },
		{ "with a projectile attack", function(ctx, T)
			local o = otherSkill(ctx, T, SkillType.Attack, SkillType.Projectile)
			if o then return CLOSE, "Hit first with " .. o .. "." end
			return NOFIT, "You have no projectile attack."
		end },
		{ "further than ([%d%.]+) metres", function(_, T, m)
			if T.act.skillTypes[SkillType.Melee] then return NOFIT, "This is a melee skill." end
			return SOMETIMES, "Only on enemies more than " .. m .. " metres away."
		end },
		{ "combo", function(ctx, T)
			local o = otherSkill(ctx, T, SkillType.Attack, SkillType.Melee)
			if o then return CLOSE, "Needs Combo first, built by hitting with your other melee skills, such as " .. o .. "." end
			return NOFIT, "You have no other melee attack to build Combo."
		end },
		{ "while you are on low life", function() return CANT, "Only if you play on Low Life." end },
		{ "low life", function() return SOMETIMES, "Only for the last part of each enemy's Life." end },
		{ "corpse", function() return SOMETIMES, "Needs corpses close by, so not on a lone boss." end },
		{ "isolated", function() return SOMETIMES, "Only on enemies standing alone." end },
	}

	local function judgeRage(ctx, T, row)
		local r = ctx.rage
		if not r.covered then
			if #r.unsure > 0 then return CANT, string.format("Needs %g Rage a use. Some things in the build may give Rage, but the text sets a condition: %s", row.n, r.unsure[1]) end
			return NOFIT, string.format("Needs %g Rage a use, and nothing in this build gives Rage.", row.n)
		end
		if T.now.held then return CANT, string.format("Spends %g Rage a use, and you hold this skill. The text does not say if that counts once or again and again.", row.n) end
		if r.perSec <= 0 then return CLOSE, string.format("Needs %g Rage a use. %s", row.n, r.others[1] or "") end
		if T.gi == ctx.main then
			local share = math.min(1, r.perSec / (row.n * math.max(0.01, T.now.speed)))
			return share >= 0.9 and READY or share >= 0.5 and CLOSE or NOFIT, string.format("Spends %g Rage a use. Your Rage pays for about %.0f%% of uses.", row.n, share * 100)
		end
		local wait = row.n / r.perSec
		return wait <= QUICK and READY or CLOSE, string.format("Spends %g Rage a use. Your main skill refills that in about %.0f seconds.", row.n, math.ceil(wait))
	end
	local function judgeGlory(ctx, T, row, rows, inUse)
		local g = gloryIncome(ctx, T, rows)
		local need = string.format("Needs %g Glory a use. ", row.n)
		if g.perSec > 0 then
			local wait = row.n / g.perSec
			return wait <= QUICK and READY or CLOSE, need .. table.concat(g.parts, " ") .. string.format(" That fills it in about %.0f seconds.", math.ceil(wait)), wait
		elseif g.perRound > 0 then
			return CLOSE, need .. table.concat(g.parts, " ") .. string.format(" Using each of them once gives %.1f Glory.", g.perRound)
		elseif g.unread then
			return CANT, need .. "PathTune cannot turn this into a number: " .. g.unread
		elseif inUse then
			return CANT, need .. "Nothing PathTune can see fills it. If it works in the game, the build has a source PathTune cannot see."
		end
		return NOFIT, need .. "Nothing in this build fills it."
	end

	-- Verdict and the reason, for a support in skill T. `inUse`: the player has it now, so it is never "Not a fit".
	local function judge(ctx, T, ge, id, inUse)
		local lab = Upgrade.label(id)
		if not lab then return CANT, "PathTune has not reviewed this gem yet." end
		if lab.confidence ~= "ok" then return CANT, lab.context ~= "" and lab.context or "The game text does not say how this works." end
		local rows = Upgrade.resourceRows(ge)
		local v, why, wait
		for _, r in ipairs(rows) do
			if r.dir == "uses" and r.res == "rage" then v, why = judgeRage(ctx, T, r) end
			if r.dir == "uses" and r.res == "glory" then v, why, wait = judgeGlory(ctx, T, r, rows, inUse) end
		end
		if not v and (lab.when == "build" or lab.when == "moment") then
			local lines = select(2, Upgrade.supportStats(ge))
			local all = lower(table.concat(lines, "; "))
			for _, c in ipairs(CONDITIONS) do
				local a, _, m = all:find(c[1])
				if a then v, why = c[2](ctx, T, m) break end
			end
			if not v and #lab.needs_state > 0 then
				local ids, own, other = {}, false, false
				for _, S in ipairs(ctx.skills) do if S ~= T and S.id then ids[#ids + 1] = S.id end end
				other = Upgrade.feeds(ids, id)
				for _, n in ipairs(lab.needs_state) do
					if n.by ~= "other" then
						own = own or num(T.now.states[n.state]) > 0 or (T.id and Upgrade.feeds({ T.id }, id)) or false
					end
					-- PoB's own chance counts too: many skills can Shock or Ignite without their text saying so
					for _, S in ipairs(ctx.skills) do other = other or (S ~= T and S.now.dps > 0 and num(S.now.states[n.state]) > 0) end
				end
				if #(lab.also_state or {}) > 0 then own = false end
				local state = lab.needs_state[1].state:gsub("_", " ")
				if own then v, why = READY, "This skill can cause what it needs: " .. state .. "."
				elseif other then v, why = CLOSE, "Another of your skills can cause what it needs: " .. state .. "."
				else v, why = NOFIT, "Needs " .. state .. ", and PathTune found nothing in this build that causes it." end
			end
			if not v then
				local _, uses = Upgrade.links(ge)
				for res in pairs(uses) do
					if res ~= "Rage" then
						local from = Upgrade.buildLinks(T.grp)[res].gives
						if #from > 0 then v, why = READY, string.format("Uses %ss. You get them from %s.", res, table.concat(from, ", "))
						else v, why = NOFIT, string.format("Uses %ss, and none of your other skills give them.", res) end
						break
					end
				end
			end
			if not v then v, why = lab.when == "moment" and SOMETIMES or CANT, lab.note ~= "" and lab.note or (lines[1] or "") .. "." end
		end
		if inUse and v == NOFIT then v = CANT end
		return v or READY, why or "", wait
	end

	-- ---------- the price of a support, in words ----------
	local LOSES = { G_AILMENT = "ailments", G_BLOCKS_OWN = "part of what the skill does by itself", G_OTHER = "something else the skill does", G_DEFENCE = "some of your defence",
		G_DURATION = "duration", G_CONTROL = "control over where it hits", G_AREA = "area", G_LIMIT = "how many you can have", G_DAMAGE_TYPE = "a type of damage",
		G_CRIT = "Critical Hits", G_SUPPORT_SLOTS = "support sockets" }
	function Upgrade.tradeoffs(gemId, act)
		local lab, gd = Upgrade.label(gemId), data.gems[gemId]
		local ge = gd and gd.grantedEffect
		if not ge then return nil end
		if not lab then return { play = "unreviewed", needs = {}, loses = {}, confidence = "unclear", needsTest = false, cost = "Not reviewed yet." } end
		local parts = {}
		for _, n in ipairs(act and Upgrade.needs(ge, act) or {}) do parts[#parts + 1] = n.text end
		if lab.play ~= "free" or #lab.loses > 0 then
			if #parts == 0 or lab.play == "adjust" then
				local text = lab.note ~= "" and lab.note or lab.context
				if text ~= "" then parts[#parts + 1] = text end
			end
			local lost = {}
			for _, g in ipairs(lab.loses) do lost[#lost + 1] = LOSES[g] or "something" end
			if #lost > 0 then parts[#parts + 1] = "You give up " .. table.concat(lost, " and ") .. "." end
			if #parts == 0 then parts[1] = (select(2, Upgrade.supportStats(ge))[1] or "") .. "." end
		end
		local cooldown = num(ge.levels and ge.levels[1] and ge.levels[1].cooldown)
		return { play = lab.play, when = lab.when, needs = lab.needs, loses = lab.loses, confidence = lab.confidence, needsTest = lab.needs_test == true,
			cost = table.concat(parts, " "), context = lab.context, everySeconds = lab.play == "stops" and cooldown > 0 and cooldown or nil }
	end

	-- Runs `work` and puts every gem, setting and choice back, even after an error
	local function safely(work)
		local tab, main = build.skillsTab, build.mainSocketGroup
		local saved = {}
		for i, grp in ipairs(tab.socketGroupList) do
			local sets = {}
			for j, gm in ipairs(grp.gemList) do sets[j] = { gm = gm, set = gm.statSet } end
			saved[i] = { grp = grp, gems = grp.gemList, sets = sets }
		end
		local ok, res = pcall(work)
		build.mainSocketGroup = main
		for _, s in ipairs(saved) do
			s.grp.gemList = s.gems
			for _, x in ipairs(s.sets) do x.gm.statSet = x.set end
			tab:ProcessSocketGroup(s.grp)
		end
		build.calcsTab:BuildOutput()
		if not ok then error(res, 0) end
		return res
	end
	local function prepare()
		local ctx = survey()
		ctx.power = 0
		if ctx.mainSkill then
			local env = select(3, calculate(ctx.main))
			ctx.power = num(env.enemyDB.multipliers.EnemyPower) + num(env.enemyDB:Sum("BASE", nil, "Multiplier:EnemyPower"))
			if ctx.power == 0 then ctx.power = num(env.modDB:Sum("BASE", nil, "Multiplier:EnemyPower")) end
		end
		ctx.rage = rageIncome(ctx)
		return ctx
	end
	local function resourcesOf(ctx)
		local M = ctx.mainSkill
		if not M then return nil end
		local f, r = M.now, ctx.rage
		local glory = {}
		for _, T in ipairs(ctx.skills) do
			for _, c in ipairs(T.current) do
				for _, row in ipairs(Upgrade.resourceRows(c.ge)) do
					if row.res == "glory" and row.dir == "uses" then glory[#glory + 1] = string.format("%s on %s needs %g a use", c.name, T.name, row.n) end
				end
			end
		end
		return {
			skill = M.name,
			mana = { spent = f.manaS, back = f.manaReg + f.manaLeech, lull = f.lull, hold = f.hold },
			life = { spent = f.lifeS, back = f.lifeReg + f.lifeLeech },
			rage = { perSec = r.perSec, steady = r.steady, max = r.max, covered = r.covered, set = r.set, sources = r.sources, others = r.others },
			glory = glory,
		}
	end
	local function check()
		local ctx = prepare()
		local supports = {}
		for _, T in ipairs(ctx.skills) do
			for _, c in ipairs(T.current) do
				local v, why = judge(ctx, T, c.ge, c.id, true)
				local bonus = Upgrade.promises(c.ge)[1]
				supports[#supports + 1] = { groupIndex = T.gi, skill = T.name, name = c.name, verdict = v, why = why, bonus = bonus and bonus.line or nil }
			end
		end
		return { resources = resourcesOf(ctx), supports = supports }
	end
	-- For tests: the bonus read from a support's text, against PoB's own switch for the same condition
	local function compareSwitch(params)
		local ctx = survey()
		local T = ctx.byGroup[num(params.groupIndex)]
		local gd = data.gems[params.gemId]
		local list = {}
		for _, c in ipairs(T.current) do if #list < 4 then list[#list + 1] = c end end
		list[#list + 1] = { id = gd.id, ge = gd.grantedEffect, data = gd, inst = h.newGemInstance(gd, nil, 0) }
		put(T, list)
		local function dps() return h.dpsOf((calculate(T.gi))) end
		local input, res = build.configTab.input, { off = dps() }
		res.read = Upgrade.withMod(Upgrade.promises(gd.grantedEffect)[1].mod, dps)
		local had = input[params.switch]
		input[params.switch] = true
		build.configTab:BuildModList()
		res.pob = dps()
		input[params.switch] = had
		build.configTab:BuildModList()
		return res
	end

	function Upgrade.supportPlan(params)
		if params.mode == "check" then return safely(check) end
		if params.mode == "switch" then return safely(function() return compareSwitch(params) end) end
		error("Unknown support_plan mode: " .. tostring(params.mode))
	end
end
