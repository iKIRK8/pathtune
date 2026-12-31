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

	-- Which parts of a skill hit one enemy on every use (made by engine/gem_review/skill_parts.py); nil when it is not known
	local parts
	function Upgrade.skillParts(ge)
		parts = parts or readJson("skill_parts.json")
		local list = {}
		for i, set in ipairs(ge.statSets or {}) do
			for _, label in ipairs(parts[ge.id] or {}) do if set.label == label then list[#list + 1] = i end end
		end
		return list[1] and list or nil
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
	local function buildRows(tree)
		local more, less = tree and tree.addNodes or {}, tree and tree.removeNodes or {}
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
			for _, l in ipairs(not less[n] and n.sd or {}) do add(n.dn, l) end
		end
		for n in pairs(more) do for _, l in ipairs(n.sd or {}) do add(n.dn, l) end end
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
	local function isStart(n) return n.type == "ClassStart" or n.type == "AscendClassStart" end
	local function isLineage(gd) return (gd and gd.tags and gd.tags.lineage) == true end

	local function facts(out, act)
		local t = act.skillTypes
		local f = { dps = h.dpsOf(out), speed = num(out.Speed), hitChance = num(out.HitChance) / 100, ehp = num(out.TotalEHP),
			mana = num(out.ManaCost), life = num(out.LifeCost), manaS = num(out.ManaPerSecondCost), lifeS = num(out.LifePerSecondCost),
			manaPool = num(out.ManaUnreserved) > 0 and num(out.ManaUnreserved) or num(out.Mana),
			-- Life is only spent down to Low Life, never to zero
			lifePool = math.max(0, (num(out.LifeUnreserved) > 0 and num(out.LifeUnreserved) or num(out.Life)) - 0.35 * num(out.Life)),
			manaReg = num(out.ManaRegenRecovery), manaLeech = Upgrade.gain(out, "Mana"), lifeReg = num(out.LifeRegenRecovery), lifeLeech = Upgrade.gain(out, "Life"),
			maxRage = num(out.MaximumRage), rage = num(out.Rage), states = {} }
		for st, key in pairs(STATES) do f.states[st] = num(out[key] or math.max(num((out.MainHand or {})[key]), num((out.OffHand or {})[key]))) end -- PoB 2 leaves some attack chances on the hands
		f.held = t[SkillType.Channel] and (f.manaS > 0 or f.lifeS > 0) and f.mana + f.life == 0 or false
		local function lasts(pool, spend, back) return spend > back + 0.001 and pool / (spend - back) or NONSTOP end
		f.manaLull, f.lifeLull = lasts(f.manaPool, f.manaS, f.manaReg), lasts(f.lifePool, f.lifeS, f.lifeReg)
		f.manaHit, f.lifeHit = lasts(f.manaPool, f.manaS, f.manaReg + f.manaLeech), lasts(f.lifePool, f.lifeS, f.lifeReg + f.lifeLeech)
		f.lull = math.min(NONSTOP, f.manaLull, f.lifeLull)
		f.hold = math.min(NONSTOP, f.manaHit, f.lifeHit)
		return f
	end
	Upgrade.facts = facts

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
		local f = M and (M.live or M.now)
		local r = { perSec = 0, flat = 0, sources = {}, unsure = {}, others = {}, max = M and f.maxRage or 0 }
		local function add(row, src)
			if row.res ~= "rage" or row.dir == "uses" then return end
			local t = M and M.act.skillTypes or {}
			local works = (row.per == "melee hit" and t[SkillType.Melee] and t[SkillType.Attack]) or (row.per == "hit" and t[SkillType.Attack])
			local text = src .. ": " .. row.line
			if works and not row.cond and f.dps > 0 then
				r.perSec = r.perSec + row.n * hitsThatCount(f)
				r.sources[#r.sources + 1] = text
			elseif row.dir == "gives" and row.per == "second" and not row.cond then
				r.perSec, r.flat = r.perSec + row.n, r.flat + row.n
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
		r.helped = num(ctx.helperRage) -- Rage a second from the skills that help, known once the whole build is calculated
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

	-- The reviewed note in words for the player: sentences about the review itself are left out
	function Upgrade.playerNote(lab)
		local parts = {}
		for sentence in ((lab.note or "") .. " "):gmatch("(.-%.)%s+") do
			if not (sentence:find("%u_%u") or sentence:find("%f[%a][Tt]ext%f[%A]") or sentence:find("[Dd]escription") or sentence:find("%f[%a]stat%f[%A]") or sentence:find("not stated")) then parts[#parts + 1] = sentence end
		end
		if (lab.context or "") ~= "" then parts[#parts + 1] = lab.context end
		return table.concat(parts, " ")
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
		local perSec = r.perSec + r.helped
		if perSec <= 0 then return CLOSE, string.format("Needs %g Rage a use. %s", row.n, r.others[1] or "") end
		-- Seen in the game: a skill you hold pays once, when it starts
		if T.now.held then
			return math.min(r.max, perSec * QUICK) >= row.n and READY or CLOSE, string.format("Spends %g Rage when you start, and no more while you hold the skill. DPS counts the bonus for the whole time you hold it.", row.n)
		end
		if T.gi == ctx.main then
			local share = math.min(1, perSec / (row.n * math.max(0.01, T.now.speed)))
			return share >= 0.9 and READY or share >= 0.5 and CLOSE or NOFIT, string.format("Spends %g Rage a use. Your Rage pays for about %.0f%% of uses.", row.n, share * 100)
		end
		local wait = row.n / perSec
		return wait <= QUICK and READY or CLOSE, string.format("Spends %g Rage a use. Your %s refills that in about %.0f seconds.", row.n, r.helped > 0 and "build" or "main skill", math.ceil(wait))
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
		if lab.confidence ~= "ok" then return CANT, Upgrade.playerNote(lab) ~= "" and Upgrade.playerNote(lab) or "The game text does not say how this works." end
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
			if not v then local note = Upgrade.playerNote(lab)
				v, why = lab.when == "moment" and SOMETIMES or CANT, note ~= "" and note or (lines[1] or "") .. "." end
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
				local text = Upgrade.playerNote(lab)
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
		local config, input = build.configTab, {}
		for k, v in pairs(config.input) do input[k] = v end
		local ok, res = pcall(work)
		build.mainSocketGroup = main
		for k in pairs(config.input) do if input[k] == nil then config.input[k] = nil end end
		for k, v in pairs(input) do config.input[k] = v end
		config:BuildModList()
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
			-- without a boss chosen, PoB still counts the Power of one Unique enemy
			if ctx.power == 0 then ctx.power = num(env.modDB:Override(nil, "MonsterPower") or env.modDB:Sum("BASE", nil, "MonsterPower")) end
		end
		ctx.rage = rageIncome(ctx)
		-- Life and Glory start switched on only for a build that already pays with them
		ctx.uses = { mana = true, rage = true, life = false, glory = false }
		for _, T in ipairs(ctx.skills) do
			if T.now.life + T.now.lifeS > 0 then ctx.uses.life = true end
			for _, c in ipairs(T.current) do
				for _, row in ipairs(Upgrade.resourceRows(c.ge)) do if row.res == "glory" and row.dir == "uses" then ctx.uses.glory = true end end
			end
		end
		return ctx
	end
	-- Marks the skills whose supports are chosen by their own damage. The others are chosen by what they do for the whole build.
	-- A skill another one needs beside it is never judged by its own damage.
	local function roles(ctx, jobs)
		local best, partner = 0, {}
		for _, T in ipairs(ctx.skills) do best = math.max(best, T.now.dps) end
		for _, T in ipairs(ctx.skills) do
			local others = {}
			for _, S in ipairs(ctx.skills) do if S ~= T then others[#others + 1] = S.ge end end
			for _, kinds in ipairs(T.id and Upgrade.partnersFor(T.id, others) or {}) do
				-- only when it is the one skill that fits
				if #kinds == 1 then partner[kinds[1]] = T.name end
			end
		end
		for _, T in ipairs(ctx.skills) do
			local j = jobs[T.gi]
			-- damage the whole-build number leaves out can only be judged by itself
			local helps = j and not j.spends and (j.job ~= "damage" or j.timed and j.counted)
			T.damage = T.now.dps > 0 and (T.gi == ctx.main or not partner[T.ge.name] and not helps and (j ~= nil or T.now.dps >= best * 0.1))
		end
		return best, partner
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
			skill = M.name, uses = ctx.uses,
			mana = { spent = f.manaS, back = f.manaReg + f.manaLeech, lull = f.lull, hold = f.hold },
			life = { spent = f.lifeS, back = f.lifeReg + f.lifeLeech },
			rage = { perSec = r.perSec, steady = r.steady, max = r.max, covered = r.covered, set = r.set, sources = r.sources, others = r.others },
			glory = glory,
		}
	end
	-- What the player told us about the fight, for the whole-build number. No answer about parrying means about every 10 seconds.
	local function fight(ctx, params)
		local gap = params.parryEvery
		if gap == nil then gap = 10 end
		return { parryEvery = gap and math.max(1, num(gap)) or false, mainRage = ctx.rage.perSec - ctx.rage.flat, flatRage = ctx.rage.flat, fixed = params.fixedParry == true }
	end
	-- The whole-build number and every skill's job, as the build is now. Without a main skill there is neither.
	local function judgeAll(ctx, params)
		local A = fight(ctx, params)
		local whole = Upgrade.H.whole(ctx, A)
		local jobs = whole and Upgrade.H.jobs(ctx, whole, A) or {}
		ctx.helperRage = whole and whole.helperRage
		ctx.rage = rageIncome(ctx)
		return whole, jobs, A
	end
	local function putJob(s, j)
		if j then s.job, s.also, s.serves, s.jobText, s.missing, s.uptime = j.job, j.also, j.serves, j.text, j.missing, j.uptime end
		return s
	end
	local function check(params)
		local ctx = prepare()
		local whole, jobs, A = judgeAll(ctx, params)
		roles(ctx, jobs)
		local supports, skills = {}, {}
		for _, T in ipairs(ctx.skills) do
			skills[#skills + 1] = { groupIndex = T.gi, name = T.name, planned = T.damage or jobs[T.gi] ~= nil, deals = T.now.dps > 0, dps = T.now.dps, isMain = T.gi == ctx.main, maxSockets = math.max(0, math.min(MAX_SUPPORTS, MAX_GEMS - T.actives)) }
			putJob(skills[#skills], jobs[T.gi])
			for _, c in ipairs(T.current) do
				local v, why = judge(ctx, T, c.ge, c.id, true)
				local bonus = Upgrade.promises(c.ge)[1]
				supports[#supports + 1] = { groupIndex = T.gi, skill = T.name, name = c.name, verdict = v, why = why, bonus = bonus and bonus.line or nil }
			end
		end
		return { whole = whole and { dps = whole.dps, ehp = whole.ehp, busy = whole.busy, parryEvery = A.parryEvery, needsParry = whole.needsParry, notCounted = whole.notCounted,
				manaNet = whole.manaNet, lifeNet = whole.lifeNet, rage = whole.rage, uptime = whole.uptime, bursts = whole.bursts } or nil,
			resources = resourcesOf(ctx), supports = supports, skills = skills, lullSeconds = ctx.mainSkill and math.min(8, ctx.mainSkill.now.lull) or 8 }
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

	-- ---------- the planner ----------
	local WIDTH, SHORT = 5, 22
	-- shortcut: only the 3 strongest left-out supports of each kind are tried in every place, the rest are judged by one test
	local LEFT_TRIES = 3
	local POOLS = { energy_shield = "Energy Shield", runic_ward = "Runic Ward", flask = "Flask charges", mana = "a share of your Mana", minion = "Life of your minions" }

	-- The switches on the screen, and the label on a gem each of them answers for
	local PART_OF = { F_MOVE = "move", F_COOLDOWN = "wait", F_RELOAD = "wait", F_LOCKOUT = "wait", F_DELAY = "wait",
		G_AREA = "area", G_DURATION = "duration", G_CONTROL = "control", G_AILMENT = "ailment", G_DEFENCE = "defence", G_CRIT = "damage", G_DAMAGE_TYPE = "damage" }
	local PART_GROUP = { move = "flow", wait = "flow", setup = "flow", area = "givesup", duration = "givesup", control = "givesup", ailment = "givesup",
		defence = "givesup", damage = "givesup", other = "givesup" }
	-- The parts of a trade-off the player has not accepted
	local function refused(req, tags, rest, parts)
		local before = #parts
		local function check(part) if not req.parts[part] then parts[#parts + 1] = part end end
		for _, t in ipairs(tags) do check(PART_OF[t] or rest) end
		if #tags == 0 then check(rest) end
		return #parts > before
	end

	-- Why a support may not go into a plan by itself: { groups }, reason. No groups = allowed.
	local function gate(ctx, T, c, req)
		local lab, groups, why = Upgrade.label(c.id), {}, nil
		local function add(id, text)
			for _, g in ipairs(groups) do if g == id then return end end
			groups[#groups + 1] = id
			why = why or text
		end
		local v, reason, wait = judge(ctx, T, c.ge, c.id, c.now)
		c.verdict, c.why, c.parts = v, reason, {}
		if not lab or lab.confidence ~= "ok" then add("unclear", reason) return groups, why end
		if lab.play == "stops" and refused(req, lab.flow, "setup", c.parts) then add("flow") end
		if lab.when == "moment" and not req.sometimes then add("sometimes") end
		if #lab.loses > 0 and refused(req, lab.loses, "other", c.parts) then add("givesup") end
		local glory = false
		for _, n in ipairs(lab.needs) do
			if POOLS[n.what] and n.how ~= "fed" and (n.how == "pays" or n.what == "minion") then
				add("pool", "It spends " .. POOLS[n.what] .. ", and PathTune cannot tell how long that lasts.")
			elseif n.what == "life" and n.how == "pays" and not req.life then add("life")
			elseif n.what == "rage" and not req.rage then add("rage")
			elseif n.what == "glory" then
				glory = true
				if not req.glory then add("glory") end
				-- The main skill cannot fill its own Glory, so stopping to charge it is the player's choice
				if v ~= READY and not (v == CLOSE and T.gi ~= ctx.main) or (T.gi == ctx.main and not wait) then add("condition", reason) end
			elseif n.what == "combo" and n.how == "locked" then add("condition", reason) end
		end
		for _, n in ipairs(Upgrade.needs(c.ge, T.act)) do
			local part = n.id == "move" and "move" or (n.id == "cooldown" or n.id == "reload") and "wait"
			if part and not req.parts[part] then add("flow", n.text) c.parts[#c.parts + 1] = part
			elseif n.id == "cost" then add("pool", n.text)
			elseif n.id == "combo" or n.id == "ranged" or n.id == "melee" or n.id == "corpse" or n.id == "minion" then
				add("condition", n.text)
				if n.text:find("you have no", 1, true) and not c.now then c.verdict = NOFIT end
			end
		end
		-- The player knows better than the text whether a support in use works
		if not glory and not c.now and v ~= READY and not (lab.when == "moment" and v == SOMETIMES) then add("condition", reason) end
		return groups, why
	end

	-- Would the change leave another skill waiting for something nothing causes any more?
	local function harms(ctx, T, f)
		for st, users in pairs(ctx.wanted) do
			if STATES[st] and num(T.now.states[st]) > 0 and num(f.states[st]) <= 0 then
				for _, V in ipairs(ctx.skills) do
					if V ~= T and users[V.gi] then
						local other
						-- the skill that waits for the state cannot be the one that causes it
						for _, S in ipairs(ctx.skills) do other = other or (S ~= T and S ~= V and num((S.live or S.now).states[st]) > 0) end
						if not other then return string.format("%s needs %s, and then nothing in the build would cause it.", V.name, st:gsub("_", " ")) end
					end
				end
			end
		end
	end
	local function wantedStates(ctx)
		ctx.wanted = {}
		for _, T in ipairs(ctx.skills) do
			local ids = { T.id }
			for _, c in ipairs(T.current) do ids[#ids + 1] = c.id end
			for _, id in ipairs(ids) do
				for _, n in ipairs((Upgrade.label(id) or {}).needs_state or {}) do
					ctx.wanted[n.state] = ctx.wanted[n.state] or {}
					if n.by ~= "self" then ctx.wanted[n.state][T.gi] = true end
				end
			end
		end
	end

	local function readRequest(params)
		local allow, use = params.allow or {}, params.use or {}
		local req = { sometimes = allow.sometimes == true, parts = {}, list = nil,
			mana = use.mana ~= false, rage = use.rage ~= false, life = use.life, glory = use.glory,
			lull = tonumber(params.lullSeconds), lineage = params.lineage == true, focus = params.focus or "main",
			only = tonumber(params.groupIndex), sockets = params.sockets or {}, replaceUnseen = params.replaceUnseen == true,
			accept = {}, refuse = {}, locked = {} }
		for _, k in ipairs({ "accept", "refuse" }) do
			for _, x in ipairs(params[k] or {}) do req[k][num(x.groupIndex) .. "|" .. tostring(x.gemId)] = true end
		end
		-- Every kind of trade-off has its own switch (2.2). One without a choice follows its group.
		local group = { flow = allow.flow == true, givesup = allow.givesup ~= false }
		local parts = type(allow.parts) == "table" and allow.parts or {}
		for id, g in pairs(PART_GROUP) do
			if parts[id] == nil then req.parts[id] = group[g] else req.parts[id] = parts[id] == true end
		end
		if type(params.groups) == "table" then
			req.list = {}
			for _, gi in ipairs(params.groups) do req.list[num(gi)] = true end
		end
		for _, x in ipairs(params.locked or {}) do req.locked[num(x.groupIndex) .. "|" .. num(x.gemIndex)] = true end
		return req
	end

	-- Which supports stay whatever happens: locked, switched off, feeding another skill, or doing something DPS does not show
	local function fixedGems(ctx, T, req)
		local fixed, room = {}, math.min(MAX_SUPPORTS, MAX_GEMS - T.actives)
		local locked = 0
		for _, c in ipairs(T.current) do if req.locked[T.gi .. "|" .. c.index] or c.off then locked = locked + 1 end end
		T.sockets = math.max(locked, math.min(room, math.max(0, math.floor(tonumber(req.sockets[tostring(T.gi)]) or #T.current))))
		local links, own = Upgrade.buildLinks(T.grp), Upgrade.links(T.ge)
		local later = {}
		for _, c in ipairs(T.current) do
			local key = T.gi .. "|" .. c.id
			if req.locked[T.gi .. "|" .. c.index] then
				c.locked, c.stays = true, "You locked it."
				fixed[#fixed + 1] = c
				if #gate(ctx, T, c, req) > 0 then
					T.notes[#T.notes + 1] = string.format("%s is locked, so it stays. %s", c.name, (Upgrade.tradeoffs(c.id, T.act) or {}).cost or "")
				end
			elseif c.off then
				c.stays = "Switched off, so PathTune left it alone."
				fixed[#fixed + 1] = c
			elseif not req.refuse[key] then
				c.groups, c.gateWhy = gate(ctx, T, c, req)
				-- What it does for the player is not in the damage number, so "only works sometimes" or "gives something up" is no reason to drop it
				local soft = #c.groups > 0 and not req.replaceUnseen
				for _, g in ipairs(c.groups) do soft = soft and (g == "sometimes" or g == "givesup") end
				if #c.groups == 0 or soft or req.accept[key] then
					local gives, feeds = Upgrade.links(c.ge), {}
					for _, res in ipairs(Upgrade.RESOURCES) do
						if (gives[res] or (gives.more and own[res])) and #links[res].uses > 0 then feeds[#feeds + 1] = res .. " for " .. table.concat(links[res].uses, ", ") end
					end
					if #feeds > 0 then
						c.stays = "Gives " .. table.concat(feeds, ", and ") .. "."
					elseif not req.replaceUnseen then
						local without = {}
						for _, x in ipairs(T.current) do if x ~= c then without[#without + 1] = x end end
						put(T, without)
						local f = T.quick()
						-- the same or more damage without it: it is there for something else
						if f and f.dps > 0.999 * T.now.dps then c.stays, c.unmeasured = "It does something the damage number does not show.", true end
					end
					if req.accept[key] then c.stays = c.stays or "You chose it." end
					if c.stays then c.groups = {} end
					if c.stays then later[#later + 1] = c end
				end
			end
		end
		for _, c in ipairs(later) do if #fixed < T.sockets then fixed[#fixed + 1] = c end end
		return fixed
	end

	-- Every support this skill could hold: allowed ones and gated ones
	local function candidates(ctx, T, req, fixed)
		local open, shut = {}, {}
		local oneUse = num(T.out.Cooldown) > 0 and num(T.out.StoredUses) <= 1
		local inUse = {}
		for _, c in ipairs(T.current) do inUse[c.id] = c end
		for _, g in pairs(data.gems) do
			local ge = g.grantedEffect
			if ge and ge.support and g.name and (inUse[g.id] or Upgrade.gemExists(g)) and not req.refuse[T.gi .. "|" .. g.id] and fitsSkill(ge, T.act) then
				local c = inUse[g.id]
				local lineage = isLineage(g)
				local held = c ~= nil and familyIn(fixed, c)
				-- a Lineage support exists once in the whole build
				local barred = lineage and (ctx.taken[g.id] or (not req.lineage and not c))
				local spendsUse = oneUse and num(Upgrade.supportStats(ge)["base_added_cooldown_count"]) < 0
				if not held and not barred and not (c and c.off) and not (spendsUse and not c) then
					if not c then c = { id = g.id, name = stripColorCodes(g.name), ge = ge, data = g, lineage = lineage, inst = h.newGemInstance(g, nil, 0) } end
					c.groups, c.gateWhy = gate(ctx, T, c, req)
					local list = #c.groups == 0 and open or shut
					if req.accept[T.gi .. "|" .. g.id] then
						if c.verdict ~= NOFIT or c.now then
							c.stays, c.accepted = "You chose it.", true
							if #fixed < T.sockets and not familyIn(fixed, c) then fixed[#fixed + 1] = c
							else T.notes[#T.notes + 1] = "There is no room for " .. c.name .. "." end
						else
							T.notes[#T.notes + 1] = c.name .. " was not added. " .. (c.why or "")
						end
					else
						list[#list + 1] = c
					end
				end
			end
		end
		local function byId(a, b) return a.id < b.id end
		table.sort(open, byId)
		table.sort(shut, byId)
		return open, shut
	end

	local function with(list, c)
		local out = { unpack(list) }
		out[#out + 1] = c
		return out
	end
	local function keyOf(list)
		local ids = {}
		for i, c in ipairs(list) do ids[i] = c.id end
		table.sort(ids)
		return table.concat(ids, "|")
	end
	-- Sets of supports, best first. With the same damage, the one that changes the least wins.
	local function bySet(a, b)
		local da, db = math.floor(a.f.dps + 0.5), math.floor(b.f.dps + 0.5)
		if da ~= db then return da > db end
		local function new(list) local k = 0 for _, c in ipairs(list) do if not c.now then k = k + 1 end end return k end
		local na, nb = new(a.list), new(b.list)
		if na ~= nb then return na < nb end
		if #a.list ~= #b.list then return #a.list < #b.list end
		return keyOf(a.list) < keyOf(b.list)
	end
	-- Can the player keep using the skill with these supports? `tight` false: no worse than today is enough.
	local function lasts(ctx, T, f, req, bare, tight)
		local now = T.now
		if not req.life and bare.life + bare.lifeS <= 0 and f.life + f.lifeS > 0 then return false end
		if not req.mana and (f.manaS > now.manaS * 1.001 + 0.01 or f.mana > now.mana * 1.001 + 0.01) then return false end
		if T.gi == ctx.main or now.held or req.only == T.gi then
			local want = tight and T.lull or math.min(T.lull, now.lull)
			return f.lull >= want * 0.98 and f.hold >= now.hold * 0.98
		end
		return (f.mana <= f.manaPool * 0.5 or f.mana <= now.mana * 1.001) and (f.life <= f.lifePool * 0.1 or f.life <= now.life * 1.001)
	end

	local function search(ctx, T, req, fixed, open)
		put(T, fixed)
		local bare = T.quick()
		if not bare then return nil end
		T.bare = bare
		local short = {}
		if #fixed < T.sockets then
			local family = {}
			for _, c in ipairs(open) do
				if not familyIn(fixed, c) then
					put(T, with(fixed, c))
					c.f = T.quick()
					if c.f then family[#family + 1] = c end
				end
			end
			table.sort(family, function(a, b)
				if a.f.dps ~= b.f.dps then return a.f.dps > b.f.dps end
				return a.id < b.id
			end)
			local function spend(f) return f.manaS + f.lifeS + f.mana + f.life end
			local savers, feeders = 0, 0
			for _, c in ipairs(family) do
				local better
				for _, x in ipairs(short) do if Upgrade.sameFamily(x.ge, c.ge) then better = x end end
				-- the best tier of each support, and a cheaper tier only when it saves something
				local fresh = not better or spend(c.f) < spend(better.f) * 0.98
				if c.now or (fresh and #short < SHORT) then
					short[#short + 1] = c
				elseif fresh and savers < 3 and c.f.dps > bare.dps * 0.95 and spend(c.f) < spend(bare) * 0.8 then
					savers = savers + 1
					short[#short + 1] = c
				elseif fresh and feeders < 2 and ctx.rageUsed and Upgrade.links(c.ge).Rage then
					feeders = feeders + 1
					short[#short + 1] = c
				end
			end
		end
		T.fixed, T.short, T.usable = fixed, short, nil
		local seen, good = {}, {}
		local function eval(list)
			local key = keyOf(list)
			if seen[key] then return nil end
			seen[key] = true
			put(T, list)
			local f = T.quick()
			if not f then return nil end
			ctx.tried = ctx.tried + 1
			return { list = list, f = f, ok = lasts(ctx, T, f, req, bare, true), soft = lasts(ctx, T, f, req, bare, false), harm = harms(ctx, T, f) }
		end
		local function keep(x) if x and x.soft and not x.harm then good[#good + 1] = x end end
		local first = eval(fixed)
		keep(first)
		local current, whole = {}, true
		for _, c in ipairs(T.current) do
			local there = false
			for _, x in ipairs(fixed) do there = there or x == c end
			for _, x in ipairs(open) do there = there or x == c end
			whole = whole and there
			current[#current + 1] = c
		end
		for _, x in ipairs(fixed) do if not x.now then whole = false end end
		if whole and #current <= T.sockets then
			local x = eval(current)
			keep(x)
			T.usable = x and x.ok and not x.harm
			T.currentKey = keyOf(current)
		end
		local beam = { first }
		for _ = #fixed + 1, T.sockets do
			local nxt = {}
			for _, b in ipairs(beam) do
				for _, c in ipairs(short) do
					if not familyIn(b.list, c) then
						local x = eval(with(b.list, c))
						if x then nxt[#nxt + 1] = x keep(x) end
					end
				end
			end
			table.sort(nxt, bySet)
			beam = {}
			local n, bad = 0, 0
			for _, x in ipairs(nxt) do
				if x.ok and not x.harm and n < WIDTH then n = n + 1 beam[#beam + 1] = x
				-- a set that runs dry may still be saved by the next support
				elseif not x.ok and bad < 2 then bad = bad + 1 beam[#beam + 1] = x end
			end
			if #beam == 0 then break end
		end
		local function best(kind)
			local list = {}
			for _, x in ipairs(good) do if x[kind] then list[#list + 1] = x end end
			table.sort(list, bySet)
			-- today's supports stay unless the change is worth it
			for i, x in ipairs(list) do
				if T.currentKey and keyOf(x.list) == T.currentKey and list[1].f.dps < x.f.dps * 1.005 then table.insert(list, 1, table.remove(list, i)) break end
			end
			-- The full calculation has the last word: it knows attributes, resistances and Spirit
			for i = 1, math.min(40, #list) do
				put(T, list[i].list)
				local out, act = calculate(T.gi)
				if out and act and not Upgrade.breaks(T.out, out, true) then
					list[i].f = facts(out, act)
					return list[i]
				end
			end
		end
		local top = best("ok")
		if not top then
			top = best("soft")
			if top and top.f.lull < T.lull * 0.98 then
				T.notes[#T.notes + 1] = string.format("No allowed set lasts %.0f seconds with nothing to hit. This one runs dry after about %.0f seconds.", T.lull, top.f.lull)
			end
		end
		return top
	end

	-- The bonuses PoB leaves out for these supports: list of bonus texts, and the damage with all of them
	local function hiddenBonus(T, list, dps)
		local mods, gems = {}, {}
		for i, c in ipairs(list) do
			local p = not c.off and Upgrade.promises(c.ge)[1]
			if p and p.size >= 3 then
				local rest = {}
				for j, x in ipairs(list) do if j ~= i then rest[#rest + 1] = x end end
				put(T, rest)
				local plain = h.dpsOf((calculate(T.gi)))
				local full = Upgrade.withMod(p.mod, function() return h.dpsOf((calculate(T.gi))) end)
				if plain > 0 and full > plain * 1.02 and dps - plain < (full - plain) / 2 then
					mods[#mods + 1] = p.mod
					gems[#gems + 1] = c.name
				end
			end
		end
		put(T, list)
		if #mods == 0 then return nil end
		return Upgrade.withMod(table.concat(mods, "\n"), function() return h.dpsOf((calculate(T.gi))) end), gems
	end

	-- What the gated supports would add to the finished set
	local function leftOut(ctx, T, top, shut, open, req)
		local list, base = {}, top.f.dps
		for _, c in ipairs(open) do
			-- allowed, but its bonus waits for something PoB has switched off
			if c.f and not familyIn(top.list, c) and #Upgrade.promises(c.ge) > 0 then
				local lab = Upgrade.label(c.id)
				if lab.when ~= "always" then c.groups = { "condition" } shut[#shut + 1] = c end
			end
		end
		for _, c in ipairs(shut) do
			if not c.now and (c.verdict == NOFIT or familyIn(top.list, c)) then
				c.pot = -1
			else
				local p = Upgrade.promises(c.ge)[1]
				put(T, with(top.list, c))
				local f = T.quick()
				c.pot = f and (f.dps / math.max(1, base) - 1) * 100 or -1
				if p and p.size >= 3 and c.pot < p.size / 2 then c.pot, c.mod = math.max(c.pot, p.size), p.mod end
			end
		end
		table.sort(shut, function(a, b)
			if a.pot ~= b.pot then return a.pot > b.pot end
			return a.id < b.id
		end)
		local tried, families = {}, {}
		for _, c in ipairs(shut) do
			local dup = false
			for _, x in ipairs(families) do dup = dup or Upgrade.sameFamily(x.ge, c.ge) end
			local kind = c.groups[1]
			if c.now or (c.pot >= 5 and not dup and num(tried[kind]) < LEFT_TRIES) then
				tried[kind] = num(tried[kind]) + 1
				families[#families + 1] = c
				local bestDps, harm = 0, nil
				local function try(set)
					put(T, set)
					local out, act = calculate(T.gi)
					if not out or Upgrade.breaks(T.out, out, true) then return end
					local d = h.dpsOf(out)
					if d > bestDps then bestDps, harm = d, harms(ctx, T, facts(out, act)) end
				end
				local function all()
					if familyIn(top.list, c) then return end
					if #top.list < T.sockets then try(with(top.list, c)) end
					for i, x in ipairs(top.list) do
						if not x.locked and not x.off then
							local set = { unpack(top.list) }
							set[i] = c
							try(set)
						end
					end
				end
				if c.mod then Upgrade.withMod(c.mod, all) else all() end
				local gain = (bestDps / math.max(1, base) - 1) * 100
				if c.now or gain >= 5 then
					local t = Upgrade.tradeoffs(c.id, T.act)
					list[#list + 1] = { groupIndex = T.gi, skill = T.name, gemId = c.id, name = c.name, lineage = c.lineage, groups = c.groups, parts = c.parts, verdict = c.verdict,
						why = harm or c.gateWhy or c.why, cost = t.cost ~= "" and t.cost or c.gateWhy or c.why, gain = gain, usedNow = c.now == true, hidden = c.mod ~= nil,
						needsTest = t.needsTest and not c.now, everySeconds = t.everySeconds, play = t.play }
				end
			end
		end
		table.sort(list, function(a, b)
			if a.usedNow ~= b.usedNow then return a.usedNow end
			if a.gain ~= b.gain then return a.gain > b.gain end
			return a.gemId < b.gemId
		end)
		-- one for each kind of trade-off, so a strong kind cannot hide the others
		local shown, out = {}, {}
		for _, x in ipairs(list) do
			local kind = x.groups[1]
			if x.usedNow or not shown[kind] then
				out[#out + 1] = x
				if not x.usedNow then shown[kind] = true end
			end
		end
		put(T, top.list)
		return out
	end

	local function planSkill(ctx, T, req, forced)
		T.notes, T.quick = {}, fastCalc(T)
		T.lull = req.lull or math.min(8, T.now.lull)
		local fixed = fixedGems(ctx, T, req)
		local open, shut = candidates(ctx, T, req, fixed)
		local top
		if forced and #fixed < T.sockets then
			for _, c in ipairs(open) do
				if c.id == forced and not familyIn(fixed, c) then top = search(ctx, T, req, with(fixed, c), open) end
			end
		end
		top = top or search(ctx, T, req, fixed, open)
		if not top then
			local b, why = T.bare, ""
			if b and b.mana > b.manaPool * 0.5 and b.mana > T.now.mana * 1.001 then
				why = string.format(" With the supports you locked or chose, one use costs %.0f of your %.0f Mana.", b.mana, b.manaPool)
			end
			T.notes[#T.notes + 1] = "No set of supports fits these choices, so nothing changes here." .. why
			top = { list = T.current, f = T.now }
			T.failed = true
		end
		T.top, T.open, T.shut = top, open, shut
		put(T, top.list)
		T.live = top.f
		for _, c in ipairs(top.list) do if c.lineage then ctx.taken[c.id] = true end end
	end

	-- Supports of one kind that fit skill S
	local function feedersFor(S, kind)
		local list = {}
		for _, g in pairs(data.gems) do
			local ge = g.grantedEffect
			if ge and ge.support and g.name and Upgrade.gemExists(g) and not isLineage(g) and fitsSkill(ge, S.act) then
				local lab = Upgrade.label(g.id)
				local yes
				if kind == "life" then yes = num(Upgrade.supportStats(ge)["base_skill_cost_life_instead_of_mana_%"]) > 0 else yes = Upgrade.links(ge).Rage end
				if yes and lab and lab.play == "free" and lab.when == "always" then
					list[#list + 1] = { id = g.id, name = stripColorCodes(g.name), ge = ge, data = g, inst = h.newGemInstance(g, nil, 0) }
				end
			end
		end
		table.sort(list, function(a, b) return a.id < b.id end)
		return list
	end

	-- One skill only: a change to another skill that would make a left-out support work
	local function helpersFor(ctx, T, req)
		local found = {}
		local wants = {}
		for _, c in ipairs(T.shut) do
			for _, n in ipairs((Upgrade.label(c.id) or {}).needs or {}) do
				if (n.what == "glory" and req.glory and req.life and c.verdict ~= READY) or (n.what == "rage" and req.rage and not ctx.rage.covered) then
					wants[#wants + 1] = { c = c, kind = n.what == "glory" and "life" or "rage" }
				end
			end
		end
		for _, w in ipairs(wants) do
			local gain = 0
			local mod = (Upgrade.promises(w.c.ge)[1] or {}).mod
			local function value()
				for i = 0, #T.top.list do
					local set = { unpack(T.top.list) }
					if i > 0 then set[i] = w.c else set[#set + 1] = w.c end
					local x = i > 0 and T.top.list[i] or {}
					if #set <= T.sockets and not x.locked and not familyIn(T.top.list, w.c, x) then
						put(T, set)
						gain = math.max(gain, (h.dpsOf((calculate(T.gi))) / math.max(1, T.top.f.dps) - 1) * 100)
					end
				end
			end
			value()
			if gain < 5 and mod then Upgrade.withMod(mod, value) end
			put(T, T.top.list)
			if gain >= 5 then
				local best
				for _, S in ipairs(ctx.skills) do
					if S ~= T and #S.current < math.min(MAX_SUPPORTS, MAX_GEMS - S.actives) then
						for _, g in ipairs(feedersFor(S, w.kind)) do
							if not familyIn(S.current, g) then
								local list = with(S.current, g)
								local liveS, rage = S.live, ctx.rage
								put(S, list)
								local out, act = calculate(S.gi)
								if out and act and not Upgrade.breaks(S.out, out, true) then
									S.live = facts(out, act)
									ctx.rage = rageIncome(ctx)
									local v, why = judge(ctx, T, w.c.ge, w.c.id, false)
									if (v == READY or v == CLOSE) and (not best or (v == READY and best.v ~= READY)) then
										local _, apply = arrange(S, list)
										best = { v = v, groupIndex = S.gi, name = S.name, change = "Add " .. g.name .. " to " .. S.name .. ".",
											why = string.format("Then %s could work on %s. %s", w.c.name, T.name, why), gain = gain, wants = w.c.name, needsTest = Upgrade.label(w.c.id).needs_test == true,
											freeSocket = true, apply = { groups = { { groupIndex = S.gi, gems = apply, remove = {} } } } }
									end
								end
								S.live, ctx.rage = liveS, rage
								put(S, S.current)
							end
						end
					end
				end
				if best then found[#found + 1] = best end
			end
		end
		table.sort(found, function(a, b)
			if a.gain ~= b.gain then return a.gain > b.gain end
			return a.change .. a.wants < b.change .. b.wants
		end)
		local out, seen = {}, {}
		for _, x in ipairs(found) do
			if not seen[x.change] and #out < 3 then seen[x.change] = true x.v = nil out[#out + 1] = x end
		end
		return out
	end

	local function empty(why, ctx)
		return { skills = {}, helpers = {}, leftOut = {}, notes = {}, emptyReason = why, apply = { groups = {} }, resources = ctx and resourcesOf(ctx) or nil }
	end
	-- A burst that needs charges is planned with them on, when a skill in the build makes them. PoB's own setting stays as the player left it.
	local function planCharged(ctx, T, req, forced, switch)
		local tab = build.configTab
		if not switch or T.gi == ctx.main or tab.input[switch] then return planSkill(ctx, T, req, forced) end
		local now, out = T.now, T.out
		tab.input[switch] = true
		tab:BuildModList()
		local o, act = calculate(T.gi)
		T.now, T.out = facts(o, act), o
		planSkill(ctx, T, req, forced)
		tab.input[switch] = nil
		tab:BuildModList()
		T.now, T.out, T.charged = now, out, true
		T.live = facts(calculate(T.gi))
	end
	-- `noHelpers`: leave the skills that help for the next pass
	local function plan(params, noHelpers)
		local req = readRequest(params)
		local ctx = prepare()
		for _, k in ipairs({ "life", "glory" }) do if req[k] == nil then req[k] = ctx.uses[k] end end
		if not (req.mana or req.life or req.rage or req.glory) then return empty("Switch on at least one resource.", ctx) end
		ctx.tried, ctx.taken = 0, {}
		wantedStates(ctx)
		local whole, jobs, A = judgeAll(ctx, params)
		local best, partner = roles(ctx, jobs)
		if best <= 0 then return empty("No skill in this build deals damage.", ctx) end
		local todo, setup, helpers = {}, {}, {}
		for _, T in ipairs(ctx.skills) do
			local picked = not req.only and (not req.list or req.list[T.gi]) or T.gi == req.only
			if picked and T.damage then todo[#todo + 1] = T
			elseif picked and jobs[T.gi] then helpers[#helpers + 1] = T
			elseif not req.only then setup[#setup + 1] = T end
		end
		if #todo + #helpers == 0 then return empty(req.only and "Choose a skill that is switched on first." or "Tick at least one skill.", ctx) end

		ctx.rageUsed = false
		for _, T in ipairs(ctx.skills) do
			for _, c in ipairs(T.current) do
				for _, row in ipairs(Upgrade.resourceRows(c.ge)) do ctx.rageUsed = ctx.rageUsed or (row.res == "rage" and row.dir == "uses") end
			end
		end
		local function bar()
			ctx.taken = {}
			for _, grp in ipairs(build.skillsTab.socketGroupList) do
				local planned = false
				for _, T in ipairs(todo) do planned = planned or T.grp == grp end
				for i, gm in ipairs(grp.gemList) do
					local gi = 0
					for _, T in ipairs(todo) do if T.grp == grp then gi = T.gi end end
					if isLineage(gm.gemData) and (not planned or req.locked[gi .. "|" .. i]) then ctx.taken[gm.gemId or gm.gemData.id] = true end
				end
			end
		end
		-- With Life and Glory on, the main skill pays with Life when that fills the Glory of another skill
		local payer
		if not req.only and req.life and req.glory and ctx.mainSkill and ctx.mainSkill.now.held and #todo > 1 then
			local g = feedersFor(ctx.mainSkill, "life")[1]
			payer = g and g.id
		end
		local function run(order)
			for _, T in ipairs(todo) do put(T, T.current) T.live, T.failed = nil, nil end
			bar()
			for _, T in ipairs(order) do planCharged(ctx, T, req, T.gi == ctx.main and payer or nil, jobs[T.gi] and jobs[T.gi].switch) end
			local sum = 0
			for _, T in ipairs(order) do sum = sum + T.top.f.dps / math.max(1, T.now.dps) end
			return sum
		end
		local function ordered(mainFirst)
			local list = { unpack(todo) }
			table.sort(list, function(a, b)
				if (a.gi == ctx.main) ~= (b.gi == ctx.main) then return (a.gi == ctx.main) == mainFirst end
				if a.now.dps ~= b.now.dps then return a.now.dps > b.now.dps end
				return a.gi < b.gi
			end)
			return list
		end
		-- The order only decides who gets a support that exists once, so both orders are tried only when that matters
		if req.focus == "balanced" and req.lineage and #todo > 1 then
			local a = run(ordered(true))
			if run(ordered(false)) > a then else run(ordered(true)) end
		else
			run(ordered(req.focus ~= "finisher"))
		end

		local after
		if whole then
			ctx.hm, ctx.rage = nil, rageIncome(ctx)
			if noHelpers then for _, T in ipairs(helpers) do T.top = { list = T.current, f = T.now } T.notes, T.sockets = {}, #T.current end end
			-- How the main skill fills Rage with the supports it has at this moment
			local M = ctx.mainSkill
			local function now(exact)
				if exact then M.live = facts(calculate(M.gi)) elseif M.top and M.quick then M.live = M.quick() or M.live end
				ctx.rage = rageIncome(ctx)
				return fight(ctx, params)
			end
			-- The best set for a skill alone is not always the best one for the build, so the damage skills the estimate counts are part of this search
			local counted, share = {}, Upgrade.H.whole(ctx, now(true)).share
			for _, T in ipairs(todo) do if not T.failed and (T == M or share[T.gi] or whole.share[T.gi]) then counted[#counted + 1] = T end end
			after = Upgrade.H.search(ctx, noHelpers and {} or helpers, req, { fight = now, damage = counted, seconds = tonumber(params.helperSeconds) or 60, put = put, familyIn = familyIn, candidates = candidates,
				calculate = calculate, facts = facts, harms = harms, lasts = lasts, room = function(T) return math.min(MAX_SUPPORTS, MAX_GEMS - T.actives) end })
			ctx.tried = ctx.tried + num(after.tried)
		end

		local out = empty(nil, ctx)
		local apply = out.apply.groups
		if after then
			out.whole = { before = whole.dps, after = after.whole.dps, ehpBefore = whole.ehp, ehpAfter = after.whole.ehp, parryEvery = A.parryEvery, needsParry = whole.needsParry,
				early = after.early == true, notCounted = after.whole.notCounted }
		end
		local final = {}
		for _, T in ipairs(ctx.skills) do
			local o, act = calculate(T.gi)
			final[T.gi] = facts(o, act)
		end
		local planned = { unpack(todo) }
		for _, T in ipairs(helpers) do T.helper = true planned[#planned + 1] = T end
		for _, T in ipairs(planned) do
			local f, now = final[T.gi], T.now
			local inn, outs, keep, used = {}, {}, {}, {}
			for _, c in ipairs(T.top.list) do
				if c.now then
					used[c.index] = true
					keep[#keep + 1] = { name = c.name, gemId = c.id, gemIndex = c.index, why = c.stays or "", measured = not c.unmeasured }
				else
					local t = Upgrade.tradeoffs(c.id, T.act)
					inn[#inn + 1] = { gemId = c.id, name = c.name, level = c.inst.level, lineage = c.lineage, verdict = c.verdict, why = c.why or "", groups = c.groups or {},
						play = t.play, cost = t.cost, everySeconds = t.everySeconds, needsTest = t.needsTest, accepted = c.accepted == true, measured = true, text = select(2, Upgrade.supportStats(c.ge)) }
				end
			end
			for _, c in ipairs(T.current) do if not used[c.index] then outs[#outs + 1] = c.name end end
			if T.charged then T.notes[#T.notes + 1] = "Its supports were chosen for a use with charges. The DPS shown is without them, as in Path of Building."
			elseif not T.helper and f.dps < now.dps * 0.995 then T.notes[#T.notes + 1] = "This is less damage than now, because your choices rule out something this skill uses today." end
			-- both compare the skill's own damage, which is not what a helper is for
			local met, waits
			if not T.helper then
				met, waits = hiddenBonus(T, T.top.list, f.dps)
				for _, x in ipairs(leftOut(ctx, T, { list = T.top.list, f = f }, T.shut, T.open, req)) do out.leftOut[#out.leftOut + 1] = x end
			end
			if T.sockets == 0 then T.notes[#T.notes + 1] = "This skill has no supports now. Set how many support sockets it has." end
			local function spend(x) return { mana = x.held and x.manaS or x.mana, life = x.held and x.lifeS or x.life, perSecond = x.held } end
			out.skills[#out.skills + 1] = putJob({ groupIndex = T.gi, name = T.name, part = T.part, isMain = T.gi == ctx.main, role = T.helper and "helper" or "damage", partnerOf = partner[T.ge.name], sockets = T.sockets,
				maxSockets = math.min(MAX_SUPPORTS, MAX_GEMS - T.actives), before = now.dps, after = f.dps, ifMet = met, waitsFor = waits,
				["in"] = inn, out = outs, keep = keep, costBefore = spend(now), costAfter = spend(f), lullBefore = now.lull, lullAfter = f.lull,
				lastsHitting = f.hold >= NONSTOP, notes = T.notes }, jobs[T.gi])
			if #inn + #outs > 0 then
				local _, gems, remove = arrange(T, T.top.list)
				apply[#apply + 1] = { groupIndex = T.gi, gems = gems, remove = remove }
			end
			T.top.f = f
		end
		if req.only then
			if todo[1] then out.helpers = helpersFor(ctx, todo[1], req) end
		else
			for _, T in ipairs(setup) do
				out.skills[#out.skills + 1] = putJob({ groupIndex = T.gi, name = T.name, part = T.part, isMain = T.gi == ctx.main, role = "skipped", sockets = #T.current, maxSockets = #T.current,
					before = T.now.dps, after = final[T.gi].dps, ["in"] = {}, out = {}, keep = {}, notes = {}, partnerOf = partner[T.ge.name] }, jobs[T.gi])
			end
		end
		local M = ctx.mainSkill
		if M then
			out.main = { groupIndex = M.gi, name = M.name, before = M.now.dps, after = final[M.gi].dps }
			out.lullSeconds = req.lull or math.min(8, M.now.lull)
			-- a Glory support in the plan, and who fills it
			for _, T in ipairs(todo) do
				for _, c in ipairs(T.top.list) do
					local rows = Upgrade.resourceRows(c.ge)
					for _, r in ipairs(rows) do
						if r.res == "glory" and r.dir == "uses" and not out.glory then
							for _, S in ipairs(ctx.skills) do S.live = final[S.gi] end
							local g = gloryIncome(ctx, T, rows)
							out.glory = { support = c.name, skill = T.name, fedBy = table.concat(g.parts, " "), seconds = g.perSec > 0 and r.n / g.perSec or nil }
						end
					end
				end
			end
		end
		out.stillCauses = {}
		for st in pairs(STATES) do
			for _, T in ipairs(ctx.skills) do 
				if num(final[T.gi].states[st]) > 0 then
					out.stillCauses[st] = out.stillCauses[st] or {}
					table.insert(out.stillCauses[st], T.name)
				end
			end
		end
		out.tried = ctx.tried
		return out
	end

	-- For tests: the fast calculator against the full one
	local function compareSpeed(params)
		local ctx = survey()
		local T = ctx.byGroup[num(params.groupIndex)]
		T.quick = fastCalc(T)
		local res = { tried = 0, different = {} }
		local ids = {}
		for id, g in pairs(data.gems) do if g.grantedEffect and g.grantedEffect.support and Upgrade.gemExists(g) and fitsSkill(g.grantedEffect, T.act) then ids[#ids + 1] = id end end
		table.sort(ids)
		for i = 1, math.min(80, #ids) do
			local g = data.gems[ids[i]]
			put(T, { { id = g.id, ge = g.grantedEffect, inst = h.newGemInstance(g, nil, 0) } })
			local out, act = calculate(T.gi)
			local a, b = facts(out, act), T.quick()
			res.tried = res.tried + 1
			for _, k in ipairs({ "dps", "mana", "manaS", "life", "lifeS", "lull", "hold" }) do
				if math.abs(a[k] - b[k]) > 0.001 * math.max(1, math.abs(a[k])) then res.different[#res.different + 1] = g.name .. " " .. k end
			end
		end
		return res
	end

	-- The gems of one skill after a plan's change. Nothing is changed here.
	local STALE = "This plan does not fit the build any more. Search again."
	local function plannedGems(p)
		local grp = build.skillsTab.socketGroupList[math.floor(num(p.groupIndex))]
		if not grp or grp.source then error(STALE, 0) end
		local gems, gone = {}, {}
		for i, gm in ipairs(grp.gemList) do gems[i] = gm end
		for _, g in ipairs(p.gems or {}) do
			local gd = data.gems[tostring(g.gemId)]
			local i = math.floor(num(g.gemIndex))
			if not (gd and gd.grantedEffect and gd.grantedEffect.support) then error("Support gem not found: " .. tostring(g.gemId), 0) end
			if i < 1 or i > #gems + 1 or (gems[i] and not isSupport(gems[i])) then error(STALE, 0) end
			gems[i] = h.newGemInstance(gd, g.level, g.quality or 0)
		end
		for _, i in ipairs(p.remove or {}) do
			if not (gems[num(i)] and isSupport(gems[num(i)])) then error(STALE, 0) end
			gone[num(i)] = true
		end
		local list, supports = {}, {}
		for i, gm in ipairs(gems) do
			if not gone[i] then
				list[#list + 1] = gm
				if isSupport(gm) then
					for _, ge in ipairs(supports) do if Upgrade.sameFamily(ge, effectOf(gm)) then error("Two supports of the same kind cannot share a skill.", 0) end end
					supports[#supports + 1] = effectOf(gm)
				end
			end
		end
		if #supports > MAX_SUPPORTS or #list > MAX_GEMS then error("A skill can hold at most 5 support gems.", 0) end
		return grp, list
	end

	-- Puts a plan into the build. Every group is checked before the first one changes.
	function Upgrade.applySupportPlan(params)
		local groups, tree = params.groups, type(params.tree) == "table" and params.tree or nil
		if type(groups) ~= "table" or (#groups == 0 and not tree) then error("This plan has nothing to change.", 0) end
		local ready, seen = {}, {}
		for _, p in ipairs(groups) do
			local grp, list = plannedGems(p)
			if seen[grp] then error(STALE, 0) end
			seen[grp] = true
			ready[#ready + 1] = { grp = grp, list = list }
		end
		-- Stops with the tree as it was when the passives no longer fit, before any gem changes
		if tree then
			Upgrade.changeTree(tree.refunds, tree.adds)
			build.spec:AddUndoState()
		end
		for _, r in ipairs(ready) do
			r.grp.gemList = r.list
			build.skillsTab:ProcessSocketGroup(r.grp)
		end
		build.skillsTab:AddUndoState()
	end

	-- What one gem does, in the game's own words, with PathTune's note about its price
	function Upgrade.gemInfo(gemId)
		local g = data.gems[tostring(gemId)]
		local ge = g and g.grantedEffect
		if not ge then error("Gem not found: " .. tostring(gemId), 0) end
		local t = ge.support and Upgrade.tradeoffs(g.id) or {}
		local level = ge.levels and ge.levels[1] or {}
		return { gemId = g.id, name = stripColorCodes(g.name), support = ge.support == true, lineage = isLineage(g),
			tags = stripColorCodes(g.tagString or ""), description = stripColorCodes(ge.description or ""),
			-- the numbers of a skill change with its level, so only supports show theirs
			lines = ge.support and select(2, Upgrade.supportStats(ge)) or {}, cost = t.cost or "", context = t.context or "", needsTest = t.needsTest == true,
			costMultiplier = ge.support and num(level.manaMultiplier) or 0 }
	end

	-- ---------- the "Average" settings ----------
	-- Only what the main skill keeps up by itself is on. A chance counts when three or more are expected in the time the effect lasts:
	-- then at least one lands about 95% of the time. "Recently" is the past 4 seconds in the game's own rules.
	local RECENT, EXPECT = 4, 3
	local function average(params)
		local names, defaults = {}, {}
		for _, v in ipairs(h.configOptions) do if v.var then defaults[v.var] = v.defaultState or false end end
		for k in pairs(params.neutral or {}) do if defaults[k] ~= nil then names[k] = true end end
		local input, saved = build.configTab.input, {}
		for k in pairs(names) do saved[k] = input[k] end
		local function restore()
			for k in pairs(names) do input[k] = saved[k] end
			build.configTab:BuildModList()
		end
		local res = { rows = {}, keep = {} }
		local ok, err = pcall(function()
			for k in pairs(names) do input[k] = params.neutral[k] end
			build.configTab:BuildModList()
			local ctx = prepare()
			local M = ctx.mainSkill
			if not M then return end
			res.skill = M.name
			local f, out, t = M.now, M.out, M.act.skillTypes
			local hits = f.speed * f.hitChance
			local function add(var, value, why) if names[var] then res.rows[#res.rows + 1] = { var = var, value = value, why = why } end end
			local function get(key) return num(out[key] or (out.MainHand or {})[key]) end
			if f.dps > 0 then
				if Upgrade.gain(out, "Life") + Upgrade.gain(out, "Mana") + Upgrade.gain(out, "EnergyShield") > 0 then
					add("conditionLeeching", true, M.name .. " leeches while it hits.")
				end
				local r = ctx.rage
				local spent = false
				for _, c in ipairs(M.current) do
					for _, row in ipairs(Upgrade.resourceRows(c.ge)) do spent = spent or (row.res == "rage" and row.dir == "uses") end
				end
				if r.steady > 0 then
					add("multiplierRage", r.steady, string.format("About %.1f Rage a second while you hit. This is what %d seconds of hitting gives.", r.perSec, QUICK)
						.. (spent and " Rage your supports spend is not taken off." or ""))
				end
				if hits * RECENT >= EXPECT then
					local why = string.format("%s hits about %.1f times a second.", M.name, hits)
					add("conditionHitRecently", true, why)
					if t[SkillType.Melee] then add("conditionHitMeleeRecently", true, why) end
					if t[SkillType.Spell] then add("conditionHitSpellRecently", true, why) end
				end
				local crit = num(out.CritChance) / 100
				if hits * crit * RECENT >= EXPECT then
					local why = string.format("%.0f%% of about %.1f hits a second are Critical Hits.", crit * 100, hits)
					add("conditionCritRecently", true, why)
					add("conditionSkillCritRecently", true, why)
				end
				if hits * (1 - crit) * RECENT >= EXPECT then add("conditionNonCritRecently", true, "Enough of your hits are not Critical Hits.") end
				for _, a in ipairs({ { "Shock", "Shocked" }, { "Ignite", "Ignited" }, { "Chill", "Chilled" }, { "Bleed", "Bleeding" }, { "Poison", "Poisoned" } }) do
					local chance, lasts = get(a[1] .. "Chance"), get(a[1] .. "Duration")
					if hits * chance / 100 * lasts >= EXPECT then
						local why = string.format("%s has a %.0f%% chance on each hit, and it lasts %.1f seconds.", M.name, chance, lasts)
						add("conditionEnemy" .. a[2], true, why)
						if a[1] == "Ignite" then add("conditionEnemyBurning", true, why) end
					end
				end
			end
		end)
		restore()
		if not ok then error(err, 0) end
		for k in pairs(names) do if defaults[k] == true then res.keep[#res.keep + 1] = k end end
		table.sort(res.keep)
		return res
	end

	-- ---------- where the damage comes from ----------
	-- Each thing the main skill's damage may lean on is taken away on its own and the build is calculated again.
	-- `items` are items of another build: each one is put on this build, to see what it would do here.
	local function sources(params)
		local gi = build.mainSocketGroup
		local tab, spec, input = build.skillsTab, build.spec, build.configTab.input
		local grp = tab.socketGroupList[gi]
		local out, act = calculate(gi)
		if not act or not grp then return { rows = {}, items = {} } end
		local base = h.dpsOf(out)
		local f = facts(out, act)
		local src = h.hitter(out)
		local function part(key) return num(src[key] or (src.MainHand or {})[key]) end
		local res = { skill = stripColorCodes(act.activeEffect.grantedEffect.name or "Skill"), dps = base, minion = src ~= out, speed = num(src.Speed),
			hit = part("AverageDamage"), crit = part("CritChance"), manaCost = f.manaS, manaBack = f.manaReg + f.manaLeech, lifeCost = f.lifeS, lifeBack = f.lifeReg + f.lifeLeech,
			holdSeconds = f.hold < NONSTOP and f.hold or nil, rows = {}, gems = {}, items = {}, types = {} }
		for _, t in ipairs({ "Physical", "Fire", "Cold", "Lightning", "Chaos" }) do
			local v = part(t .. "StoredCombinedAvg")
			if v > 0 then res.types[#res.types + 1] = { type = t, value = v } end
		end
		-- What the player should know about every support, before any number
		for i, g in ipairs(tab.socketGroupList) do
			if g.enabled ~= false and not g.source then
				for _, c in ipairs(currentGems(g)) do
					if not c.off then
						local t = Upgrade.tradeoffs(c.id, i == gi and act or nil) or {}
						res.gems[#res.gems + 1] = { gemId = c.id, name = c.name, main = i == gi, lineage = c.lineage, play = t.play or "", cost = t.cost or "", needsTest = t.needsTest == true }
					end
				end
			end
		end
		if base <= 0 then return res end
		local function add(kind, key, name, without, extra)
			if not without then return end
			local row = extra or {}
			row.kind, row.key, row.name = kind, tostring(key), stripColorCodes(tostring(name))
			row.pct = (1 - h.dpsOf(without) / base) * 100
			if math.abs(row.pct) >= 0.1 then res.rows[#res.rows + 1] = row end
		end
		-- Supports of the main skill
		local gems = grp.gemList
		for i, gm in ipairs(gems) do
			if isSupport(gm) and gm.enabled ~= false and effectOf(gm) then
				grp.gemList = {}
				for j, o in ipairs(gems) do if j ~= i then table.insert(grp.gemList, o) end end
				tab:ProcessSocketGroup(grp)
				add("support", gm.gemId or (gm.gemData or {}).id, nameOf(gm), (calculate(gi)), { gemId = gm.gemId or (gm.gemData or {}).id })
			end
		end
		grp.gemList = gems
		tab:ProcessSocketGroup(grp)
		-- Other skills: buffs, curses and marks
		for i, g in ipairs(tab.socketGroupList) do
			if i ~= gi and g.enabled ~= false and not g.source then
				local main
				for _, gm in ipairs(g.gemList) do if not main and gm.enabled ~= false and not isSupport(gm) and effectOf(gm) then main = nameOf(gm) end end
				if main then
					g.enabled = false
					local ok, without = pcall(calculate, gi)
					g.enabled = true
					add("skill", main, main, ok and without or nil)
				end
			end
		end
		-- Settings that are on in Smart Config
		for _, v in ipairs(h.configOptions) do
			local now = v.var and input[v.var]
			local on = (v.type == "check" and now == true) or (type(now) == "number" and now > 0 and tostring(v.type):find("^count") and v.var:find("^multiplier") and not v.defaultPlaceholderState)
			if on or (v.var == "customMods" and type(now) == "string" and now:find("%S")) then
				if v.type == "check" then input[v.var] = false elseif type(now) == "number" then input[v.var] = 0 else input[v.var] = "" end
				local ok, without = pcall(function() build.configTab:BuildModList(); return (calculate(gi)) end)
				input[v.var] = now
				build.configTab:BuildModList()
				local label = v.var == "customMods" and "Modifiers you typed in yourself" or stripColorCodes(v.label or v.var):gsub("[%?:]%s*$", "")
				add("setting", v.var, type(now) == "number" and label .. ": " .. now or label, ok and without or nil)
			end
		end
		-- Items, jewels and passives go through PoB's quick calculator, which starts from the build as it is now
		local calcFunc = build.calcsTab:GetMiscCalculator()
		local function try(change)
			local ok, o = pcall(calcFunc, change)
			return ok and o or nil
		end
		for _, eq in ipairs(Upgrade.equipped()) do
			if eq.item then add("item", eq.slot, eq.item.name or eq.slot, try({ repSlotName = eq.slot, repItem = nil }), { slot = eq.slot, unique = eq.item.rarity == "UNIQUE" or eq.item.rarity == "RELIC" }) end
		end
		for name, ctrl in pairs(build.itemsTab.slots) do
			local item = ctrl.nodeId and spec.allocNodes[ctrl.nodeId] and num(ctrl.selItemId) > 0 and build.itemsTab.items[ctrl.selItemId]
			if item then add("jewel", item.name or name, item.name or name, try({ repSlotName = name, repItem = nil })) end
		end
		local small, count = {}, 0
		for id, n in pairs(spec.allocNodes) do
			if type(id) == "number" and not isStart(n) then
				if n.type == "Notable" or n.type == "Keystone" then
					add("passive", id, n.dn or n.name, try({ removeNodes = { [n] = true } }), { nodeId = id })
				elseif n.type == "Normal" then
					small[n], count = true, count + 1
				end
			end
		end
		if count > 0 then add("small", "small", count .. " small passives together", try({ removeNodes = small })) end
		for _, it in ipairs(params.items or {}) do
			local slot = tostring(it.slotName)
			local ok, item = pcall(function() return new("Item"):Item(tostring(it.raw)) end)
			-- Beside a two-handed weapon there is no room for a second item
			if ok and item and item.base and build.itemsTab.slots[slot] and not (slot:find("^Weapon 2") and h.checkOffhandOccupiedBy2H(slot)) then
				local o = try({ repSlotName = slot, repItem = item })
				if o then
					local short, need = {}, num((item.requirements or {}).level)
					if need > num(build.characterLevel) then short[1] = "level " .. need end
					for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
						local after = num(o[e .. "Resist"])
						if after < num(out[e .. "Resist"]) and after < h.resistMax(o, e) then short[#short + 1] = e .. " Resistance" end
					end
					for _, a in ipairs({ { "Str", "Strength" }, { "Dex", "Dexterity" }, { "Int", "Intelligence" } }) do
						local gap = num(o["Req" .. a[1]]) - num(o[a[1]])
						if gap > 0 and gap > num(out["Req" .. a[1]]) - num(out[a[1]]) then short[#short + 1] = a[2] end
					end
					if num(o.SpiritUnreserved) < 0 and num(o.SpiritUnreserved) < num(out.SpiritUnreserved) then short[#short + 1] = "Spirit" end
					res.items[#res.items + 1] = { slotName = slot, dps = (h.dpsOf(o) / base - 1) * 100, ehp = num(out.TotalEHP) > 0 and (num(o.TotalEHP) / num(out.TotalEHP) - 1) * 100 or 0,
						short = table.concat(short, ", ") }
				end
			end
		end
		table.sort(res.rows, function(a, b)
			if math.abs(a.pct - b.pct) > 0.001 then return a.pct > b.pct end
			return a.kind .. a.key < b.kind .. b.key
		end)
		return res
	end

	-- For the passive planner: a function that gives the damage of the whole build with other passives ({ addNodes, removeNodes }, or nil for the tree as it is).
	-- Nil when the build has one skill: then the main skill's own damage says the same. `quick` skips the search for the best rhythm; compare it only with another quick one.
	function Upgrade.wholeJudge(params)
		local function parts()
			local list = {}
			for _, grp in ipairs(build.skillsTab.socketGroupList) do for _, gm in ipairs(grp.gemList) do list[#list + 1] = { gm = gm, set = gm.statSet } end end
			return list
		end
		local function put(list) for _, x in ipairs(list) do x.gm.statSet = x.set end end
		-- a skill that opens on a part without damage is measured on another part, but only in here
		local shown = parts()
		local ctx = prepare()
		local used = parts()
		put(shown)
		local M = ctx.mainSkill
		if not M or #ctx.skills < 2 then return nil end
		return function(tree, quick)
			put(used)
			local ok, res = pcall(function()
				local out, env = Upgrade.H.calculator(M.gi, tree)()
				ctx.rows, M.live = buildRows(tree), facts(out, env.player.mainSkill)
				ctx.rage = rageIncome(ctx)
				local A = fight(ctx, params)
				A.fixed = quick
				return Upgrade.H.wholeWith(ctx, tree, A).dps
			end)
			put(shown)
			if not ok then error(res, 0) end
			return res
		end
	end

	-- ---------- supports and passives in one plan ----------
	-- Supports first, then the passives that suit those supports, then the supports again with the new passives in place.
	-- They take turns until the whole build stops getting better.
	local TURNS, TURN_SECONDS = 3, 120
	local function together(params)
		local want = params.passives
		local goal, began = want.goal or "damage", os.clock()
		local first = safely(function() return plan(params, true) end)
		if first.emptyReason then return first end
		local known, groups = { adds = {}, refunds = {} }, first.apply.groups
		local res, tree, trees, last, top
		for turn = 1, TURNS do
			if turn > 1 and os.clock() - began > TURN_SECONDS then break end
			local now = safely(function()
				for _, g in ipairs(groups) do
					local grp, list = plannedGems(g)
					grp.gemList = list
					build.skillsTab:ProcessSocketGroup(grp)
				end
				build.calcsTab:BuildOutput()
				return Upgrade.treePlans({ goal = goal, points = want.points, refunds = want.refunds, parryEvery = params.parryEvery, known = known })
			end)
			trees = trees or now
			local new = now.plans[1]
			local key = new and table.concat(new.apply.refunds, ",") .. "|" .. table.concat(new.apply.adds, ",")
			if not new or key == last then break end
			last = key
			local r = Upgrade.withTree(new.apply.refunds, new.apply.adds, function() return safely(function() return plan(params) end) end)
			local w = r.whole
			local gain = w and Upgrade.score(goal, { dps = first.whole.before, tough = first.whole.ehpBefore, hit = first.whole.ehpBefore }, { dps = w.after, tough = w.ehpAfter, hit = w.ehpAfter })
			if res and not (gain and gain > top + 0.1) then break end
			res, tree, top, groups = r, new, gain, r.apply.groups
			if not gain then break end
		end
		if tree then
			-- "Before" is the build as it is, not the build with the new passives
			local was = {}
			for _, k in ipairs(first.skills) do was[k.groupIndex] = k end
			for _, k in ipairs(res.skills) do
				local w = was[k.groupIndex]
				k.supportsOnly = w.after
				for _, key in ipairs({ "before", "costBefore", "lullBefore" }) do k[key] = w[key] end
			end
			if res.main then res.main.before = first.main.before end
			if res.whole then res.whole.before, res.whole.ehpBefore = first.whole.before, first.whole.ehpBefore end
			res.apply.tree = tree.apply
		else
			res = safely(function() return plan(params) end)
		end
		res.passives = { goal = trees.goal, points = trees.points, refunds = trees.refunds, unspentPoints = trees.unspentPoints, plan = tree }
		return res
	end

	function Upgrade.supportPlan(params)
		Upgrade.H.failAt = tonumber(params.failAt) -- tests only: stops at this calculation
		if params.mode == "check" then return safely(function() return check(params) end) end
		if params.mode == "sources" then return safely(function() return sources(params) end) end
		if params.mode == "average" then return safely(function() return average(params) end) end
		if params.mode == "switch" then return safely(function() return compareSwitch(params) end) end
		if params.mode == "speed" then return safely(function() return compareSpeed(params) end) end
		if params.mode == "states" then return safely(function() return Upgrade.H.compareStates(params) end) end
		if params.mode then error("Unknown support_plan mode: " .. tostring(params.mode)) end
		if type(params.passives) == "table" then return together(params) end
		return safely(function() return plan(params) end)
	end
end
