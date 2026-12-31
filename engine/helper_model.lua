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
	-- `tree`: passives to add or remove for it, as PoB's own calculators take them
	function H.calculator(gi, tree)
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
			env = calcs.initEnv(build, "CALCULATOR", tree, { cachedPlayerDB = pdb, cachedEnemyDB = edb, cachedMinionDB = mdb, env = env, accelerate = env and REUSE or nil })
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

	-- ---------- what one skill does, read from PoB's output, its buffs and the text of its gems ----------
	-- shortcut: the text only says who makes and spends what; a gem whose text uses other words is not seen, add its wording here
	local CHARGES = { frenzy = "useFrenzyCharges", power = "usePowerCharges", endurance = "useEnduranceCharges" }
	local CHARGE_NAMES = { "endurance", "frenzy", "power" }
	local AILMENTS = { "Bleed", "Ignite", "Poison" }
	local NEVER = 1e9
	local RAGE_SECONDS = 12 -- how long Rage may take to build up, the planner's own limit
	local MOST_STATES = 5 -- effects that are on part of the time and calculated in every combination
	local function title(c) return c:sub(1, 1):upper() .. c:sub(2) end
	local function r3(v) return math.floor(num(v) * 1000 + 0.5) / 1000 end
	local function effectOf(gm) return gm.grantedEffect or (gm.gemData and gm.gemData.grantedEffect) end
	local function lower(s) return ((s or ""):lower():gsub("%s+", " ")) end
	local function stem(w) return (w:gsub("ied$", "y"):gsub("ed$", ""):gsub("e$", "")) end
	-- "ParryActive" holds the word "parry", which is the same state as "parried"
	local function sameState(cond, word)
		for w in lower(cond:gsub("(%l)(%u)", "%1 %2")):gmatch("%a+") do if stem(w) == stem(word) then return true end end
		return false
	end

	-- Everything remembered for one request. Dropped with `ctx`.
	local function session(ctx)
		if ctx.hm then return ctx.hm end
		local S = { calcs = {}, lines = {}, recs = {}, memo = {}, byVar = {}, stems = {}, condVar = {}, tried = 0 }
		for _, v in ipairs(h.configOptions) do
			if v.var and not S.byVar[v.var] then
				S.byVar[v.var] = v
				local w = v.type == "check" and v.var:match("^conditionEnemy(%u%l+)$")
				if w then S.stems[#S.stems + 1] = { stem = stem(lower(w)), var = v.var } end
			end
		end
		ctx.hm = S
		return S
	end
	local function groups() return build.skillsTab.socketGroupList end
	local function nameOf(grp)
		local gm = grp.gemList[1]
		return gm and h.stripColorCodes(gm.nameSpec or (effectOf(gm) or {}).name or "Skill") or "Skill"
	end
	local function calcFor(S, gi, lists)
		S.calcs[gi] = S.calcs[gi] or H.calculator(gi, S.tree)
		S.tried = S.tried + 1
		return S.calcs[gi](lists)
	end
	-- The lines of a gem at its own level and quality
	local function linesOf(S, gm)
		local ge = effectOf(gm)
		if not ge then return {} end
		local key = tostring(ge) .. "|" .. num(gm.level) .. "|" .. num(gm.quality)
		if S.lines[key] then return S.lines[key] end
		local out = {}
		local function add(x)
			for _, set in ipairs(x.statSets or {}) do
				local ok, raw = pcall(function()
					local stats = calcLib.buildSkillInstanceStats({ level = math.max(1, num(gm.level)), quality = num(gm.quality) }, x, set)
					return data.describeStats(stats, set.statDescriptionScope or "gem_stat_descriptions")
				end)
				for _, l in ipairs(ok and raw or {}) do
					l = lower(h.stripColorCodes(l))
					if not out[l] then out[l] = true out[#out + 1] = l end
				end
			end
		end
		add(ge)
		for _, x in ipairs(gm.gemData and gm.gemData.additionalGrantedEffects or {}) do add(x) end
		S.lines[key] = out
		return out
	end
	local function gemKey(gi)
		local t, grp = {}, groups()[gi]
		for i, gm in ipairs(grp.gemList) do t[i] = tostring(gm.gemId or gm.nameSpec) .. ":" .. num(gm.level) .. ":" .. num(gm.quality) .. (gm.enabled == false and "x" or "") end
		table.sort(t)
		return gi .. (grp.enabled == false and "off" or "") .. "|" .. table.concat(t, "|")
	end

	local function readText(S, r, gm, durationMod)
		for _, l in ipairs(linesOf(S, gm)) do
			local n = tonumber(l:match("requires? ([%d%.]+) glory"))
			if n then r.glory = math.max(r.glory or 0, n) end
			n = tonumber(l:match("generates? ([%d%.]+)%% of monster power as glory"))
			if n then r.gloryHit = num(r.gloryHit) + n / 100 end
			n = tonumber(l:match("glory equal to ([%d%.]+)%% of life spent on other skills"))
			if n then r.gloryLife = num(r.gloryLife) + n / 100 end
			n = tonumber(l:match("([%d%.]+)%% less glory from unique"))
			if n then r.gloryLess = 1 - n / 100 end
			for _, c in ipairs(CHARGE_NAMES) do
				-- one boss: "Unique monsters grant 3" counts, a kill does not happen
				local many = l:match("unique monsters grant ([%d%.]+) " .. c .. " charge") or l:match("grants? ([%d%.]+) " .. c .. " charge") or (l:find("grants? an? " .. c .. " charge") and 1)
				if many and not l:find("%f[%a]kill") then
					r.makes[c] = num(r.makes[c]) + tonumber(many)
					r.eats = r.eats or l:match("consumes (%a+) on hit")
				end
				if l:find("requires? [%d%.]+ " .. c .. " charge") then r.spends = c end
			end
			n = tonumber(l:match("([%d%.]+)%% chance to grant an additional charge"))
			if n then r.extra = num(r.extra) + n / 100 end
			n = tonumber(l:match("grants? ([%d%.]+) rage on melee hit")) or tonumber(l:match("gain ([%d%.]+) rage on melee hit"))
			if n and r.melee then r.makes.rageHit = num(r.makes.rageHit) + n end
			local a, b = l:match("grants? ([%d%.]+) rage per ([%d%.]+) power")
			if a then r.makes.ragePower = num(r.makes.ragePower) + tonumber(a) / tonumber(b) end
			n = tonumber(l:match("counting up to ([%d%.]+) power"))
			if n then r.maxPower = n end
			for _, s in ipairs(S.stems) do
				n = tonumber(l:match("%f[%a]" .. s.stem .. "%a* enemies for ([%d%.]+) second"))
				if n then r.states[#r.states + 1] = { var = s.var, dur = n * durationMod } end
			end
		end
	end
	-- One skill as it is now. `ctx.byGroup` has already chosen the part that deals the damage.
	local function read(S, ctx, gi)
		local key = gemKey(gi)
		if S.recs[key] then return S.recs[key] end
		local grp = groups()[gi]
		local o, env = calcFor(S, gi)
		local a = env.player.mainSkill
		if not a or a.socketGroup ~= grp then S.recs[key] = false return false end
		local T, t = ctx.byGroup[gi], a.skillTypes
		local r = { gi = gi, name = T and T.name or nameOf(grp), source = grp.source ~= nil, o = o, dps = h.dpsOf(o), avg = num(o.AverageDamage), minion = o.Minion ~= nil,
			speed = num(o.Speed), hit = num(o.HitChance) / 100, cooldown = num(o.Cooldown), mana = num(o.ManaCost), life = num(o.LifeCost), lifeS = num(o.LifePerSecondCost),
			states = {}, makes = {}, kinds = {}, passive = t[SkillType.HasReservation] == true, banner = t[SkillType.Banner] == true,
			attack = t[SkillType.Attack] == true, melee = t[SkillType.Attack] and t[SkillType.Melee] or false }
		local lab = T and T.id and Upgrade.label(T.id) or { needs = {}, roles = {}, needs_state = {} }
		r.label = lab
		-- PoB gives the cooldown as the use time of a skill that has one, so the rate before the cooldown is used
		local rate = r.cooldown > 0 and num((o.MainHand or {}).CastRate or o.CastRate) or r.speed
		r.time = num(o.WarcryCastTime) > 0 and num(o.WarcryCastTime) or rate > 0 and 1 / rate or num(a.activeEffect.grantedEffect.castTime)
		if t[SkillType.SummonsTotem] then
			r.totem = { dur = num(o.TotemDuration), time = num(o.TotemPlacementTime) * math.max(1, num(o.TotemsSummoned)) }
		elseif num(o.Duration) > 0 and T and T.part and r.dps > 0 then
			r.part = num(o.Duration) -- a lasting part that works beside the main skill
		end
		if r.cooldown <= 0 and not r.passive and ((t[SkillType.AppliesCurse] and not t[SkillType.Mark]) or t[SkillType.Offering]) then r.again = num(o.Duration) end
		-- What this skill changes in the others inside PoB: its buffs and the Spirit it takes
		local buffs = { tostring(r3(o.SpiritUnreserved)) }
		for _, b in ipairs(a.buffList) do
			r.kinds[b.type] = true
			for _, x in ipairs(b.modList) do buffs[#buffs + 1] = tostring(b.type) .. b.name .. x.name .. tostring(x.type) .. (type(x.value) == "number" and r3(x.value) or type(x.value)) end
			if b.cond or b.enemyCond then r.states[#r.states + 1] = { cond = b.cond or b.enemyCond, dur = num(o.Duration) } end
		end
		table.sort(buffs)
		r.buffs = table.concat(buffs, ";")
		-- a state the player only makes by answering an enemy's hit
		r.answers = lower(a.activeEffect.grantedEffect.description):find("hit you would take", 1, true) ~= nil
		local durationMod = calcLib.mod(a.skillModList, a.skillCfg, "Duration", "PrimaryDuration")
		for _, gm in ipairs(grp.gemList) do
			local ge = effectOf(gm)
			if gm.enabled ~= false and ge and (ge.support or gm == a.activeEffect.srcInstance or #grp.gemList == 1) then readText(S, r, gm, durationMod) end
		end
		r.gloryHit = r.gloryHit and r.gloryHit * num(r.gloryLess or 1)
		for _, n in ipairs(lab.needs or {}) do if n.what == "charges" and n.how == "must" then r.mustSpend = true end end
		-- PoB counts some charge spenders as one burst; it only does so with the charges in hand
		if r.spends then
			local b = calcFor(S, gi, { { H.modsOf(S.byVar[CHARGES[r.spends]], true) } })
			r.burst = num(b.AverageBurstHits) > num(o.AverageBurstHits) and num(b["Removable" .. title(r.spends) .. "Charges"]) > 0
		end
		S.recs[key] = r
		return r
	end
	-- The switch that turns a PoB buff's condition on
	local function varOf(S, s)
		if s.var then return s.var end
		if S.condVar[s.cond] == nil then
			S.condVar[s.cond] = false
			for _, v in ipairs(h.configOptions) do
				if v.type == "check" and v.var and v.apply and not S.condVar[s.cond] then
					local ok, a, b = pcall(H.modsOf, v, true)
					for _, l in ipairs(ok and { a, b } or {}) do for _, m in ipairs(l) do if m.name == "Condition:" .. s.cond then S.condVar[s.cond] = v.var end end end
				end
			end
		end
		return S.condVar[s.cond]
	end

	-- The model works out Rage and timed effects by itself. So the player's Rage and every ticked switch a skill in the build causes are off
	-- while it runs, or they would count twice. Everything is put back at the end, also after an error.
	local function quietly(ctx, fn)
		local tab, input = build.configTab, build.configTab.input
		local S = session(ctx)
		local had, inside = {}, S.inside
		if inside then return fn(S) end
		S.inside = true
		local ok, res = pcall(function()
			if not S.off then
				S.off = { multiplierRage = true }
				for gi, grp in ipairs(groups()) do
					local r = grp.enabled ~= false and read(S, ctx, gi)
					for _, s in ipairs(r and gi ~= ctx.main and r.states or {}) do
						local var = varOf(S, s)
						if var then S.off[var] = true end
					end
				end
				-- those calculators still hold the player's settings
				S.calcs, S.recs, S.memo = {}, {}, {}
			end
			for var in pairs(S.off) do had[var] = input[var] input[var] = nil end
			tab:BuildModList()
			return fn(S)
		end)
		for var, v in pairs(had) do input[var] = v end
		tab:BuildModList()
		S.inside = nil
		if not ok then error(res, 0) end
		return res
	end

	-- ---------- how often each helper is used, and how long its effect is on ----------
	-- `before` is the first round's answer: time taken from the main skill also takes its hits, and with them Rage and Glory.
	local function rotation(S, ctx, M, helpers, A, every, before)
		local free = before and 1 - before.busy or 1
		local hits = M.attack and math.min(2, M.speed * M.hit) * free or 0 -- the game counts one hit each 0.5 s
		local R = { busy = 0, uptime = {}, rage = A.flatRage + A.mainRage * free, charges = {}, per = {}, cost = {}, beside = {}, maker = {} }
		-- seconds until the skill has the Glory it asks for. Its own Life cost does not fill it.
		local function gloryWait(r)
			if not r.glory then return 0 end
			local life = M.lifeS * free
			for _, x in ipairs(helpers) do if x ~= r and before and before.per[x.gi] then life = life + x.life / before.per[x.gi] end end
			local rate = num(r.gloryHit) * ctx.power * hits + num(r.gloryLife) * life
			return rate > 0 and r.glory / rate or NEVER
		end
		R.gloryWait = gloryWait
		for _, r in ipairs(helpers) do
			local ready, dur = math.max(r.cooldown, gloryWait(r)), r.part or 0
			for _, s in ipairs(r.states) do dur = math.max(dur, s.dur) end
			local period, cost
			if r.totem then
				if r.totem.dur > 0 and not r.mustSpend then period, cost = r.totem.dur, r.totem.time R.beside[r.gi] = 1 end
			elseif r.again and r.again > 0 then
				period, cost = math.max(r.again, r.time), r.time
			elseif not r.passive and not r.spends and (r.cooldown > 0 or r.glory) then
				-- a Banner's Glory can build while it stands; any other Glory skill gains none while it is active
				period, cost = math.max(r.glory and not r.banner and ready + dur or ready, dur, r.time), r.time
			end
			-- a skill that uses up a short state another skill makes, and grants charges for it
			if r.eats then
				for _, x in ipairs(A.all) do
					for _, s in ipairs(x ~= r and x.states or {}) do if s.cond and sameState(s.cond, r.eats) then R.maker[r.gi] = x end end
				end
				local x = R.maker[r.gi]
				if x then
					cost = x.time + r.time
					period = math.max(period or 0, ready, cost, x.answers and every or 0)
				end
			end
			if period and period < NEVER then
				R.per[r.gi], R.cost[r.gi] = period, cost
				R.busy = R.busy + cost / period
				if r.part then R.beside[r.gi] = math.min(1, r.part / period) end
			end
		end
		-- more than all of the time: everything comes round less often
		local slow = math.max(1, R.busy)
		R.busy = R.busy / slow
		for _, r in ipairs(helpers) do
			local period = R.per[r.gi]
			if period then
				period = period * slow
				R.per[r.gi] = period
				if r.part or r.totem then R.beside[r.gi] = R.beside[r.gi] / slow end
				local longest = {}
				for _, s in ipairs(r.states) do
					local var = varOf(S, s)
					if var then longest[var] = math.max(longest[var] or 0, s.dur) end
				end
				for var, dur in pairs(longest) do R.uptime[var] = 1 - (1 - num(R.uptime[var])) * (1 - math.min(1, dur / period)) end
				if R.maker[r.gi] or not r.eats then
					for _, c in ipairs(CHARGE_NAMES) do if r.makes[c] and r.eats then R.charges[c] = num(R.charges[c]) + r.makes[c] * (1 + num(r.extra)) / period end end
					R.rage = R.rage + num(r.makes.rageHit) / period + num(r.makes.ragePower) * math.min(ctx.power, r.maxPower or ctx.power) / period
				end
			end
		end
		return R
	end

	-- ---------- the whole build: average damage and toughness ----------
	local KEEP = { "SpiritUnreserved", "Mana", "ManaUnreserved", "MaximumRage", "ManaPerSecondCost", "LifePerSecondCost", "Speed" }
	for _, a in ipairs({ "Str", "Dex", "Int" }) do KEEP[#KEEP + 1] = a KEEP[#KEEP + 1] = "Req" .. a end
	for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do KEEP[#KEEP + 1] = e .. "Resist" KEEP[#KEEP + 1] = "Missing" .. e .. "Resist" end
	for _, a in ipairs(AILMENTS) do KEEP[#KEEP + 1] = a .. "DPS" KEEP[#KEEP + 1] = a .. "StacksMax" end
	local function measure(S, gi, tag, world, lists)
		local key = gemKey(gi) .. "/" .. tag .. "/" .. world
		local x = S.memo[key]
		if not x then
			local o = calcFor(S, gi, lists)
			x = { dps = h.dpsOf(o), ehp = num(o.TotalEHP), life = num(o.LifeRegenRecovery) + Upgrade.gain(o, "Life"), mana = num(o.ManaRegenRecovery) + Upgrade.gain(o, "Mana"), out = {} }
			for _, k in ipairs(KEEP) do x.out[k] = o[k] end
			x.hits, x.damage = num(o.AverageBurstHits), num(o.AverageBurstDamage)
			for _, c in ipairs(CHARGE_NAMES) do x[c] = num(o["Removable" .. title(c) .. "Charges"]) end
			S.memo[key] = x
		end
		return x
	end
	-- Bleeding, Ignite and Poison of two skills do not add up: the stronger one counts, unless they stack
	local function besideMain(x, main)
		local d = x.dps
		for _, a in ipairs(AILMENTS) do if num(x.o[a .. "StacksMax"]) <= 1 then d = d - math.min(num(x.o[a .. "DPS"]), num(main[a .. "DPS"])) end end
		return math.max(0, d)
	end
	local function evaluate(S, ctx, A)
		local M, helpers, world = nil, {}, {}
		for gi, grp in ipairs(groups()) do
			local r = grp.enabled ~= false and read(S, ctx, gi)
			if r and gi == ctx.main then M = r
			elseif r then
				-- skills that come with a weapon or an item only count as makers
				if not r.source then helpers[#helpers + 1] = r end
				world[#world + 1] = gi .. ":" .. r.buffs
			end
			if r then A.all[#A.all + 1] = r end
		end
		world = table.concat(world, "|")
		local alone = measure(S, ctx.main, "", world)
		M.speed, M.lifeS = num(alone.out.Speed), num(alone.out.LifePerSecondCost)
		local spenders = {}
		for _, r in ipairs(helpers) do if r.spends then spenders[r.spends] = num(spenders[r.spends]) + 1 end end

		local function round(every, before)
			local R = rotation(S, ctx, M, helpers, A, every, before)
			local rage = math.floor(math.min(num(alone.out.MaximumRage), RAGE_SECONDS * R.rage))
			local always, part, tag, vars = {}, {}, "r" .. rage, {}
			if rage > 0 then always[1] = { H.modsOf(S.byVar.multiplierRage, rage) } end
			for var, u in pairs(R.uptime) do if not build.configTab.input[var] and u > 0.01 then vars[#vars + 1] = var end end
			table.sort(vars, function(a, b) if R.uptime[a] ~= R.uptime[b] then return R.uptime[a] > R.uptime[b] end return a < b end)
			for _, var in ipairs(vars) do
				local l = { H.modsOf(S.byVar[var], true) }
				if R.uptime[var] >= 0.999 then always[#always + 1] = l tag = tag .. "," .. var
				-- shortcut: more than 5 at once are not combined, the shortest ones are left out; raise it when a build has that many
				elseif #part < MOST_STATES then part[#part + 1] = l l.u, l.var = R.uptime[var], var end
			end
			-- every combination of the effects that are on part of the time, by how likely it is
			local avg = { dps = 0, ehp = 0, life = 0, mana = 0 }
			for m = 0, 2 ^ #part - 1 do
				local l, t, p = { unpack(always) }, tag, 1
				for i, s in ipairs(part) do
					local on = math.floor(m / 2 ^ (i - 1)) % 2 == 1
					p = p * (on and s.u or 1 - s.u)
					if on then l[#l + 1] = s t = t .. "," .. s.var end
				end
				local x = measure(S, ctx.main, t, world, l)
				for k in pairs(avg) do avg[k] = avg[k] + p * x[k] end
			end
			local busy, share, bursts, used = R.busy, {}, {}, {}
			local function burst(r, damage, time, wait, hits)
				if busy > 0.999 or time <= 0 or wait >= NEVER then return end
				local period = math.max(wait, time / (1 - busy))
				local b = { name = r.name, groupIndex = r.gi, every = period, seconds = time, damage = damage, hits = hits, perSecond = damage / period }
				-- only worth stopping for when it beats the main skill in the same time
				if damage / time > avg.dps then
					share[r.gi], busy = damage / period, busy + time / period
					R.per[r.gi], R.cost[r.gi] = period, time
					bursts[#bursts + 1] = b
				end
			end
			for _, r in ipairs(helpers) do
				local period = R.per[r.gi]
				local onlyHits = period and not R.maker[r.gi] and not r.totem and not r.part and not r.again and #r.states == 0 and not next(r.makes) and not next(r.kinds)
				if R.beside[r.gi] then share[r.gi] = besideMain(r, alone.out) * R.beside[r.gi]
				elseif onlyHits and r.avg > 0 then
					-- time already counted for a skill that does nothing but hit is given back, then it has to earn it
					busy = busy - R.cost[r.gi] / period
					R.per[r.gi] = nil
					burst(r, r.avg, r.time, period)
				elseif period and r.avg > 0 then share[r.gi] = r.avg / period end
			end
			for _, r in ipairs(helpers) do
				local income = r.burst and num(R.charges[r.spends]) / spenders[r.spends] or 0
				if income > 0 then
					local l = { unpack(always) }
					l[#l + 1] = { H.modsOf(S.byVar[CHARGES[r.spends]], true) }
					local x = measure(S, r.gi, tag .. "," .. r.spends, world, l)
					burst(r, x.damage, x.hits / math.max(0.1, num(x.out.Speed)), math.max(x[r.spends] / income, R.gloryWait(r)), x.hits)
				end
			end
			local spendMana, spendLife, extra = num(alone.out.ManaPerSecondCost) * (1 - busy), num(alone.out.LifePerSecondCost) * (1 - busy), 0
			for _, r in ipairs(helpers) do
				if R.per[r.gi] then
					spendMana, spendLife = spendMana + r.mana / R.per[r.gi], spendLife + r.life / R.per[r.gi]
					local x = R.maker[r.gi]
					if x then spendMana, spendLife = spendMana + x.mana / R.per[r.gi], spendLife + x.life / R.per[r.gi] end
				end
				extra = extra + num(share[r.gi])
			end
			share[ctx.main] = avg.dps * (1 - busy)
			return { dps = share[ctx.main] + extra, ehp = avg.ehp, lifeNet = avg.life - spendLife, manaNet = avg.mana - spendMana, busy = busy, rage = rage, uptime = R.uptime,
				bursts = bursts, per = R.per, share = share, out = alone.out, maker = R.maker, charges = R.charges, helperRage = R.rage - A.flatRage - A.mainRage * (before and 1 - before.busy or 1) }
		end
		-- the first round tells how much time is left for the main skill, the second one uses it
		local function rhythm(every) return round(every, round(every)) end
		local best, chain = nil, false
		for _, r in ipairs(helpers) do chain = chain or r.eats ~= nil end
		local every = A.parryEvery or NEVER
		best = rhythm(every)
		-- the player goes through the chain only as often as it helps
		if chain and every < NEVER and not A.fixed then
			for _, k in ipairs({ 2, 4, NEVER }) do
				local x = rhythm(every * k)
				if x.dps > best.dps then best = x end
			end
		end
		best.needsParry = false
		for _, r in ipairs(helpers) do
			for _, x in ipairs(r.eats and A.all or {}) do
				if x ~= r and x.answers then for _, s in ipairs(x.states) do best.needsParry = best.needsParry or s.cond ~= nil and sameState(s.cond, r.eats) end end
			end
		end
		best.notCounted = {}
		for _, r in ipairs(helpers) do
			if not best.share[r.gi] and (r.avg > 0 or r.dps > 0 or r.minion) then best.notCounted[#best.notCounted + 1] = r.name end
		end
		return best
	end
	-- One number for the whole build, or nil without a main skill
	-- A: parryEvery = seconds between enemy hits the player answers (false: never), mainRage = Rage a second from the main skill's hits, flatRage = Rage a second from anything else
	function H.whole(ctx, A)
		if not ctx.mainSkill then return nil end
		return quietly(ctx, function(S)
			return evaluate(S, ctx, { parryEvery = A.parryEvery, mainRage = num(A.mainRage), flatRage = num(A.flatRage), fixed = A.fixed, all = {} })
		end)
	end

	-- The same number with other passives. Nothing but the text of the gems is remembered from one tree to the next.
	function H.wholeWith(ctx, tree, A)
		local S = session(ctx)
		S.tree, S.calcs, S.recs, S.memo = tree, {}, {}, {}
		return H.whole(ctx, A)
	end

	-- ---------- each skill's job ----------
	-- What the rest of the build loses when skill gi is switched off: shares of the whole build's damage and toughness
	function H.effect(ctx, gi, A, whole)
		local grp = groups()[gi]
		return quietly(ctx, function()
			local on = grp.enabled
			grp.enabled = false
			local ok, w = pcall(H.whole, ctx, A)
			grp.enabled = on
			if not ok then error(w, 0) end
			return { dps = (whole.dps - w.dps - num(whole.share[gi])) / math.max(1, whole.dps), ehp = (whole.ehp - w.ehp) / math.max(1, whole.ehp) }
		end)
	end
	local JOB_LINES = { strengthens = "Its effect is counted as always on.", weakens = "Its effect is counted as always on.", protects = "It makes you tougher.",
		unmeasured = "Path of Building cannot calculate what this skill does for the others." }
	local RESOURCES = { frenzy = "Frenzy Charge", power = "Power Charge", endurance = "Endurance Charge" }
	-- `whole` is the answer of H.whole for the same request `A`
	function H.jobs(ctx, whole, A)
		return quietly(ctx, function(S)
			local jobs, recs = {}, {}
			for gi, grp in ipairs(groups()) do recs[gi] = grp.enabled ~= false and read(S, ctx, gi) or nil end
			local best = 0
			for _, T in ipairs(ctx.skills) do best = math.max(best, T.now.dps) end
			-- what each skill makes and uses, its supports included
			local gives, uses = {}, {}
			for _, T in ipairs(ctx.skills) do
				gives[T], uses[T] = {}, {}
				for _, gm in ipairs(T.grp.gemList) do
					local ge = gm.enabled ~= false and effectOf(gm)
					if ge then
						local g, u = Upgrade.links(ge)
						for res in pairs(g) do gives[T][res] = true end
						for res in pairs(u) do uses[T][res] = true end
					end
				end
			end
			for _, T in ipairs(ctx.skills) do
				local r, found, serves = recs[T.gi], {}, {}
				local roles = {}
				for _, x in ipairs(r and r.label.roles or {}) do roles[x] = true end
				local function add(job) if not found[job] then found[job] = true found[#found + 1] = job end end
				local timed = r and whole.per[T.gi] ~= nil or false
				-- a skill the model has no rhythm for is compared with the best skill, as Path of Building shows it
				local own = whole.share[T.gi] and whole.share[T.gi] / math.max(1, whole.dps) or timed and 0 or T.now.dps / math.max(1, best)
				local loss = T.gi ~= ctx.main and r and H.effect(ctx, T.gi, A, whole) or { dps = 0, ehp = 0 }
				if T.gi == ctx.main or own >= 0.1 and own > loss.dps then add("damage") end
				for _, V in ipairs(ctx.skills) do
					local v, helps = recs[V.gi], false
					if V ~= T and r and v then
						for res in pairs(gives[T]) do helps = helps or res ~= "more" and uses[V][res] end
						for _, n in ipairs(v.label.needs_state or {}) do
							for _, g in ipairs(n.by ~= "self" and r.label.gives or {}) do helps = helps or g == n.state end
						end
					end
					if helps then serves[#serves + 1] = V.name end
				end
				if #serves > 0 then add("feeds") end
				local uptime
				for _, s in ipairs(r and r.states or {}) do
					local var = varOf(S, s)
					if var and whole.uptime[var] then uptime = math.max(uptime or 0, whole.uptime[var]) end
				end
				if loss.dps > 0.001 or uptime or timed and next(r.kinds) then
					local enemy = r.kinds.Curse or r.kinds.Debuff or r.kinds.AuraDebuff
					for _, s in ipairs(r.states) do enemy = enemy or s.var ~= nil and s.var:find("^conditionEnemy") ~= nil end
					add(enemy and "weakens" or "strengthens")
				end
				if loss.ehp > 0.001 or roles.defence then add("protects") end
				if roles.main or roles.burst or roles.totem_trap or roles.minion and T.now.dps > 0 then add("damage") end
				if #found == 0 then add("unmeasured") end

				local j = { job = found[1], also = { unpack(found, 2) }, serves = serves, timed = timed, counted = whole.share[T.gi] ~= nil, uptime = uptime, every = whole.per[T.gi] }
				-- something the skill must have, and nothing in the build makes
				if r and r.spends or r and r.mustSpend then
					local made = false
					for _, V in ipairs(ctx.skills) do for _, c in ipairs(CHARGE_NAMES) do made = made or V ~= T and gives[V][RESOURCES[c]] and (not r.spends or r.spends == c) end end
					if not made then j.missing = r.spends and RESOURCES[r.spends] or "Charges" end
				elseif r and r.eats and not whole.maker[T.gi] then
					local made = false
					for _, V in ipairs(ctx.skills) do for _, g in ipairs(V ~= T and recs[V.gi] and recs[V.gi].label.gives or {}) do made = made or sameState(g, r.eats) end end
					if not made then j.missing = title(stem(r.eats)) end
				end
				-- a burst is planned with the charges it spends, when the build makes them
				j.spends = r and r.spends ~= nil
				if r and r.burst and not j.missing then j.switch = CHARGES[r.spends] end
				if j.missing then j.text = "It needs " .. (j.missing:find("Charge$") and j.missing .. "s" or j.missing) .. ", and nothing in this build makes " .. (j.missing:find("Charge") and "them" or "it") .. "."
				elseif j.job == "damage" then
					j.text = T.gi == ctx.main and "Your main skill." or T.now.dps <= 0 and "Path of Building shows no damage for it." or not whole.share[T.gi] and string.format("%.0f%% of the damage of your strongest skill.", own * 100) or own >= 0.005 and string.format("%.0f%% of the total.", own * 100) or "Less than 1% of the total."
				elseif uptime then j.text = string.format("On about %.0f%% of the time.", uptime * 100)
				elseif j.every and not (r.again or r.totem) then j.text = string.format("Used about every %.0f seconds.", j.every)
				else j.text = JOB_LINES[j.job] or "" end
				jobs[T.gi] = j
			end
			return jobs
		end)
	end

	-- ---------- supports for the skills that help ----------
	local WORTH = 100 * math.log(1.01) -- a support in use only goes when the whole build gains 1%
	local TINY = 0.05
	local LIST, FEEDERS, ROUNDS = 9, 2, 3
	-- What a skill hands to the others, as text: two sets of supports with the same text do the same for them
	local function flows(r)
		local t = { r.life > 0 and "life" or "", num(r.extra), num(r.gloryHit), num(r.gloryLife) }
		for _, k in ipairs({ "frenzy", "power", "endurance", "rageHit", "ragePower" }) do t[#t + 1] = num(r.makes[k]) end
		return table.concat(t, ",")
	end
	local function delivers(r)
		local t = { flows(r), r3(r.dps), r3(r.avg), r3(r.speed), r3(r.cooldown), r3(r.time), r3(r.mana), r3(r.life), num(r.glory), r3(r.part), r3(r.again), r.totem and r3(r.totem.dur) or 0, r.buffs }
		for _, s in ipairs(r.states) do t[#t + 1] = r3(s.dur) end
		return table.concat(t, ",")
	end
	-- What a set of supports makes for other skills
	local function feedsOf(ctx, T, list)
		local own, others, out = Upgrade.links(T.ge), Upgrade.buildLinks(T.grp), {}
		for _, c in ipairs(list) do
			local gives = Upgrade.links(c.ge)
			for _, res in ipairs(Upgrade.RESOURCES) do
				if not c.off and (gives[res] or gives.more and own[res]) and #others[res].uses > 0 then out[res] = true end
			end
		end
		return out
	end
	-- Chooses supports for `helpers` by what the whole build gains. Leaves every skill's best set in its group and in T.top.
	-- P: the planner's own functions, P.fight() (the fight as for H.whole, with the gems of this moment), P.seconds (the time it may take)
	-- and P.damage: damage skills that already have the best set for themselves in T.top. They take part with the supports on their short list.
	function H.search(ctx, helpers, req, P)
		local began, early, tried, done = os.clock(), false, 0, {}
		local function late()
			early = early or os.clock() - began >= P.seconds
			return early
		end
		local function set(T, list) T.set = list P.put(T, list) end
		local function swapped(list, c, at)
			local out = { unpack(list) }
			out[at or #out + 1] = c
			return out
		end
		for _, T in ipairs(helpers) do
			T.notes, T.stay = {}, {}
			for _, c in ipairs(T.current) do
				c.unmeasured = nil
				if req.locked[T.gi .. "|" .. c.index] then c.locked, c.stays = true, "You locked it."
				elseif c.off then c.stays = "Switched off, so PathTune left it alone."
				elseif c.lineage then c.stays = "It is a Lineage support, so PathTune left it alone."
				elseif req.accept[T.gi .. "|" .. c.id] then c.stays = "You chose it."
				else c.stays = nil end
				if c.stays then T.stay[#T.stay + 1] = c end
			end
			T.sockets = math.max(#T.stay, math.min(P.room(T), math.max(0, math.floor(tonumber(req.sockets[tostring(T.gi)]) or #T.current))))
			T.open, T.shut = {}, {}
			if T.sockets > #T.stay then T.open, T.shut = P.candidates(ctx, T, req, T.stay) end
			local list = { unpack(T.stay) }
			for _, c in ipairs(T.current) do
				if not c.stays and not req.refuse[T.gi .. "|" .. c.id] and not P.familyIn(list, c) and #list < T.sockets then list[#list + 1] = c end
			end
			set(T, list)
		end
		local all = { unpack(P.damage) }
		for _, T in ipairs(helpers) do all[#all + 1] = T end
		for _, T in ipairs(P.damage) do
			for _, c in ipairs(T.fixed) do c.stays = c.stays or "" end
			T.stay, T.open, T.feeds, T.own = T.fixed, T.short, {}, T.top
			set(T, T.usable and T.current or T.top.list)
		end

		quietly(ctx, function(S)
			local fights = {}
			local function whole(fixed)
				tried = tried + 1
				local key = gemKey(ctx.main)
				local A = fights[key] or P.fight()
				fights[key] = A
				return evaluate(S, ctx, { parryEvery = A.parryEvery, mainRage = num(A.mainRage), flatRage = num(A.flatRage), fixed = fixed, all = {} })
			end
			local base = { [true] = whole(true), [false] = whole(false) }
			local function pace(T) return { T = T, cooldown = (read(S, ctx, T.gi) or {}).cooldown, per = whole(false).per[T.gi] } end
			-- `was`: the pace of the skill before the swap. A slower cooldown takes less of the player's time, but waiting is free without it, so that is no gain.
			local function score(fixed, was)
				local w, b = whole(fixed), base[fixed]
				local s = 100 * (math.log(math.max(1, w.dps) / math.max(1, b.dps)) + 0.5 * math.log(math.max(1, w.ehp) / math.max(1, b.ehp)))
				local r, per = was and read(S, ctx, was.T.gi), was and w.per[was.T.gi]
				if r and per and was.per and r.cooldown > was.cooldown + 1e-6 and per > was.per then
					local free = math.max(0.01, 1 - w.busy)
					s = s + 100 * math.log(math.max(0.01, free - r.time * (1 / was.per - 1 / per)) / free)
				end
				local poor = w.manaNet < math.min(0, b.manaNet) - 0.01
				local bad = w.ehp < b.ehp * 0.95 or poor or w.lifeNet < math.min(0, b.lifeNet) - 0.01 or Upgrade.breaks(b.out, w.out, true)
				for _, e in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
					local function most(o) return num(o[e .. "Resist"]) + num(o["Missing" .. e .. "Resist"]) end
					bad = bad or most(w.out) < most(b.out)
				end
				return bad and -math.huge or s, poor and s or -math.huge
			end
			local function forget() S.recs, S.memo = {}, {} end
			-- With the attributes and Spirit of the full calculation, for this skill, the main one and one skill for each weapon set
			local perSet, seenSet = {}, {}
			for _, V in ipairs(ctx.skills) do
				local key = tostring(V.grp.set1) .. tostring(V.grp.set2) .. tostring(V.grp.set3)
				if not seenSet[key] then seenSet[key] = true perSet[#perSet + 1] = V end
			end
			local function solid(T)
				local check = { T, ctx.mainSkill }
				for _, V in ipairs(perSet) do if V ~= T and V ~= ctx.mainSkill then check[#check + 1] = V end end
				for _, V in ipairs(check) do
					local out, act = P.calculate(V.gi)
					if not out or Upgrade.breaks(V.out, out, true) then return false end
					local f = P.facts(out, act)
					if f.mana > f.manaPool and f.mana > V.now.mana * 1.001 then return false end
					if V == T and P.harms(ctx, T, f) then return false end
					if V == T and T.own and not P.lasts(ctx, T, f, req, T.bare, T.own.ok) then return false end
				end
				return true
			end

			-- a support that changes nothing anybody can see stays where it is
			for _, T in ipairs(helpers) do
				local all = T.set
				for i, c in ipairs(all) do
					if not c.stays and not req.replaceUnseen then
						P.put(T, all)
						local w, d = whole(true), delivers(read(S, ctx, T.gi))
						local rest = { unpack(all) }
						table.remove(rest, i)
						P.put(T, rest)
						local x = whole(true)
						local moves = (w.per[T.gi] or w.share[T.gi]) and delivers(read(S, ctx, T.gi)) ~= d
						for _, k in ipairs({ "dps", "ehp", "manaNet", "lifeNet" }) do moves = moves or math.abs(w[k] - x[k]) > 1e-9 * math.max(1, math.abs(w[k])) end
						if not moves and num(w.out.SpiritUnreserved) == num(x.out.SpiritUnreserved) then c.unmeasured, c.stays = true, "Its effect cannot be measured." end
					end
				end
				P.put(T, all)
				T.stay = {}
				for _, c in ipairs(all) do if c.stays then T.stay[#T.stay + 1] = c end end
				T.feeds = feedsOf(ctx, T, all)
			end

			-- The supports worth trying on this skill, each one alone, with the charge chain running all the time
			local function shortlist(T)
				T.list, T.poor = {}, false
				if #T.stay >= T.sockets then return end
				local keep, scored = T.set, {}
				P.put(T, T.stay)
				local bare = read(S, ctx, T.gi)
				local d0, f0, s0 = bare and delivers(bare), bare and flows(bare), score(true)
				local was = pace(T)
				if bare and s0 > -math.huge then
					for _, c in ipairs(T.open) do
						if late() then break end
						if not P.familyIn(T.stay, c) then
							P.put(T, swapped(T.stay, c))
							local r = read(S, ctx, T.gi)
							if r and delivers(r) ~= d0 then
								local s, unpaid = score(true, was)
								c.gain, c.feeds = s - s0, flows(r) ~= f0
								T.poor = T.poor or unpaid - s0 > TINY
								scored[#scored + 1] = c
							end
						end
					end
				end
				P.put(T, keep)
				table.sort(scored, function(a, b) if a.gain ~= b.gain then return a.gain > b.gain end return a.id < b.id end)
				for _, c in ipairs(scored) do if #T.list < LIST and c.gain > TINY and not P.familyIn(T.list, c) then T.list[#T.list + 1] = c end end
				local extra = 0
				for _, c in ipairs(scored) do
					if c.feeds and extra < FEEDERS and not P.familyIn(T.list, c) then T.list[#T.list + 1] = c extra = extra + 1 end
				end
			end
			local function allowed(T, c, at)
				local old = T.set[at]
				if old and old.stays or P.familyIn(T.set, c, old) then return false end
				if c.lineage then for _, V in ipairs(ctx.skills) do for _, x in ipairs(V.set or V.top and V.top.list or V.current) do if x ~= old and x.id == c.id then return false end end end end
				local now = feedsOf(ctx, T, swapped(T.set, c, at))
				for res in pairs(T.feeds) do if not now[res] then return false end end
				return true
			end
			local function accept(T, list)
				done[#done + 1] = { T = T, was = T.set }
				set(T, list)
				forget()
				done[#done].dps = whole(false).dps
			end
			local function undo(n) while #done > n do local x = table.remove(done) set(x.T, x.was) end forget() end
			-- One swap at a time on one skill, until nothing helps. `held` is a support of a helper that has to stay for now; then only the helpers move.
			local function improve(held)
				local any, moved = false, true
				while moved and not late() do
					moved = false
					for _, T in ipairs(held and helpers or all) do
						local banned, again = {}, true
						while again and not late() do
							again = false
							local cur, was, best, most, id = score(false), pace(T), nil, 0, nil
							for at = 1, T.sockets do
								local old = T.set[at]
								if (old or at == #T.set + 1) and (not held or old ~= held) then
									for _, c in ipairs(T.list) do
										local key = c.id .. "|" .. at
										if not banned[key] and allowed(T, c, at) then
											if late() then break end
											local list = swapped(T.set, c, at)
											P.put(T, list)
											local s, unpaid = score(false, was)
											local over = s - cur - (old and old.now and WORTH or TINY)
											T.poor = T.poor or not old and unpaid - cur > TINY
											if over > most then best, most, id = list, over, key end
										end
									end
								end
							end
							P.put(T, T.set)
							if best and not early then
								P.put(T, best)
								local good = solid(T)
								P.put(T, T.set)
								if good then accept(T, best) moved, any = true, true else banned[id] = true end
								again = true
							end
						end
					end
				end
				return any
			end
			-- Again from the start when something changed: with other supports beside it, another list may win
			for _, T in ipairs(P.damage) do
				if T.set ~= T.top.list then
					local cur, list = score(false), T.set
					P.put(T, T.top.list)
					local better = score(false) > cur + TINY and solid(T)
					P.put(T, list)
					if better then accept(T, T.top.list) end
				end
			end
			for _ = 1, ROUNDS do
				for _, T in ipairs(all) do shortlist(T) end
				local any = improve()
				-- a support that feeds another skill may only pay after the rest has settled around it
				for _, T in ipairs(helpers) do
					for _, c in ipairs(T.list) do
						if c.feeds and not late() then
							local n, was, before, best, most = #done, score(false), pace(T), nil, -math.huge
							for at = 1, T.sockets do
								if (T.set[at] or at == #T.set + 1) and allowed(T, c, at) then
									local list = swapped(T.set, c, at)
									P.put(T, list)
									local s = score(false, before)
									if s > most then best, most = list, s end
								end
							end
							if best then P.put(T, best) if not solid(T) then best = nil end end
							P.put(T, T.set)
							if best then
								accept(T, best)
								improve(c)
								if score(false, before) < was + WORTH then undo(n) else any = true end
							end
						end
					end
				end
				if not any or late() then break end
			end
		end)

		-- The last word: every skill in full, and the number with nothing remembered. What does not hold is taken back, the last swap first.
		local whole
		while true do
			ctx.hm = nil
			whole = H.whole(ctx, P.fight(true))
			local last = done[#done]
			if not last then break end
			local fine = math.abs(whole.dps - last.dps) <= 0.001 * last.dps
			for _, V in ipairs(ctx.skills) do
				local out, act = P.calculate(V.gi)
				local f = out and P.facts(out, act)
				fine = fine and f and not Upgrade.breaks(V.out, out, true) and (f.mana <= f.manaPool or f.mana <= V.now.mana * 1.001)
			end
			if fine then break end
			done[#done] = nil
			set(last.T, last.was)
		end
		for _, T in ipairs(all) do
			local out, act = P.calculate(T.gi)
			T.top = { list = T.set, f = P.facts(out, act) }
			if not T.own and #T.set < T.sockets and T.poor then T.notes[#T.notes + 1] = "A socket stays empty. The support that would help there uses more Mana than you get back." end
			T.live, T.set = T.top.f, nil
		end
		return { early = early, tried = tried, whole = whole }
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
		local res = { states = {}, dps = h.dpsOf(before), mods = #tab.modList + #tab.enemyModList, spare = {} }
		for _, a in ipairs({ "Str", "Dex", "Int" }) do res.spare[a] = num(before[a]) - num(before["Req" .. a]) end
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
