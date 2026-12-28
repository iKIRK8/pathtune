"""Turns the two independent readings into one settled file. Every hand decision is written here, so it can be challenged."""
import os; os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json
import sys
L=lambda f:[json.loads(l) for l in open('readers/'+f,encoding='utf-8') if l.strip()]
G=json.load(open('game_text.json',encoding='utf-8'))
SUP=[x for x in G if x['support']]; SKL=[x for x in G if not x['support']]
A,B=L('supports_A.jsonl'),L('supports_B.jsonl')
N=lambda s:set(int(z) for z in s.split())
def names(s):
    r={n.strip() for n in s.split(';')}; miss=r-{x['name'] for x in SUP}; assert not miss,miss; return r
# ---- decisions on supports
STOPS=names("Breachlord's Amalgam; Burst Nova; Cadence; Echoing Cry; Expanse; Hit and Run; Hourglass; Zarokh's Refrain; Ratha's Assault; Planned Fuse; Brutus' Brain; Einhar's Beastrite")
LOCKED=names("Combo Finisher I; Combo Finisher II; Garukhan's Resolve; Meginord's Pride; Zerphi's Infamy")  # cannot be used without the resource
HOLDS=names("Charge Inhibitor; Cold Inhibitor; Fire Inhibitor; Infusion Inhibitor; Lightning Inhibitor; Tacati's Ire")
BONUS=names("Abiding Hex; Ailith's Chimes; Creeping Chill; Culmination I; Culmination II; Vruun's Inevitability; Danse Macabre; Deatheater; Enraged Warcry I; Enraged Warcry II; Jagged Ground; Medved's Felling; Minion Instability; Ngamahu's Fire; Pervasive Profanity; Profanity; Prototype Seventeen; Quench; Rageforged I; Rageforged II; Uhtred's Rite; Xibaqua's Rending; Dark Torture; Beguiling Shades; Inner Rage; Minion Pact I; Minion Pact II")
OWN=names("Biting Frost I; Biting Frost II; Exploit Weakness; Immolate; Bone Shrapnel; Morrigan's Insight; Armour Implosion; Battershout; Darktongue's Reproach; Haemocrystals; Frenzied Riposte; Elemental Discharge; Innocence's Ambition; Overpowering Fury; Sin's Lament; Blood Reave; Sand and Death")
DELAY=names("Controlled Hazard; Delayed Reaction; Long Fuse I; Long Fuse II; Remnant Resonance; Ritualistic Curse")
SPLIT={'S_MULTI_ENEMY':N('84 85 86 171 237 291 390 391 392 474 560'),'S_TIMER':N('22 23 24 26 95 96 229 230 231 293 294 295 543'),'S_ON_CRIT':N('53 120 300 337 475 549'),
 'S_PERFECT_TIMING':N('382 383 517 564 565'),'S_ENEMY_HITS_YOU':N('42 43 150 417 529'),'S_THING_DIES':N('133 152 205 243 314 349 410 411 518 520 552')}
S_YES=N('45 48 49 90 143 150 171 289 314 567'); G_NO=N('7 8 285 453 454')   # where one reader said yes and the other no
F_FIX={554:'F_MOVE',150:None,527:None}
AVERAGE={'S_CHANCE','S_RAMP','S_TIMER','S_ON_CRIT'}; BUILD={'S_COMBO_PLAY','S_ENEMY_STATE','S_MY_STATE','S_OTHER','S_PERFECT_TIMING'}  # the rest needs the right moment
def when(s): return 'always' if not s else 'moment' if s-AVERAGE-BUILD else 'build' if s&BUILD else 'average'
out=[]
for a,b,x in zip(A,B,SUP):
    n,name=a['n'],x['name']; ca,cb=set(a['codes']),set(b['codes']); both,un=ca&cb,ca|cb
    has=lambda c,k:any(z[0]==k for z in c)
    s={z for z in un if z[0]=='S'}
    if has(ca,'S')!=has(cb,'S') and n not in S_YES: s=set()
    if 'S_OTHER' in s:
        for k,v in SPLIT.items():
            if n in v: s=(s-{'S_OTHER'})|{k}
        if len(s)>1: s-={'S_OTHER'}
    g={z for z in un if z[0]=='G'}
    if has(ca,'G')!=has(cb,'G') and n in G_NO: g=set()
    if name in OWN: g.add('G_BLOCKS_OWN')
    f={z for z in both if z[0]=='F'}|({'F_OTHER'} if 'F_OTHER' in un and name not in DELAY else set())
    if name in DELAY: f={'F_DELAY'}
    if name in("Uhtred's Augury","Uhtred's Exodus","Uhtred's Omen"): s=set(); g={'G_SUPPORT_SLOTS'}
    if name=='Planned Fuse' or name=='Calculated Traps': f={'F_NEEDS_DETONATOR'}
    if n==554: f={'F_MOVE'}
    need=[{'what':z[2:].lower(),'how':'locked' if name in LOCKED and z in('R_COMBO','R_GLORY') else 'holds' if name in HOLDS else 'bonus' if name in BONUS else 'pays'} for z in sorted(un) if z[0]=='R']
    imp=max(a['flow_impact'],b['flow_impact'])
    play='stops' if name in STOPS else 'adjust' if imp>=2 or name in LOCKED or f&{'F_DELAY'} else 'free'
    conf='unclear' if 'low' in(a['confidence'],b['confidence']) else 'ok'
    out.append(dict(id=x['id'],name=name,kind='support',play=play,needs=need,when=when(s),reasons=sorted(s),flow=sorted(f),loses=sorted(g),shown=sorted(z for z in un if z[0]=='D'),gives=sorted(z[2:].lower() for z in un if z[0]=='V'),
        confidence=conf,proof=a['quote'],note=a.get('note') or b.get('note') or '',agreed=ca==cb))
P,Q=L('skills_A.jsonl'),L('skills_B.jsonl')
for a,b,x in zip(P,Q,SKL):
    roles=a['role'][:1]+[r for r in b['role'][:1] if r not in a['role'][:1]]; roles+=[r for r in a['role']+b['role'] if r in a['role'] and r in b['role'] and r not in roles]
    need=[{'what':z[2:].lower(),'how':'must' if z in b['needs'] else 'bonus'} for z in sorted(set(a['needs'])|set(b['needs']))]
    move={(1,1):'yes',(0,0):'no'}.get((int(a['carries_you']),int(b['carries_you'])),'sometimes')
    out.append(dict(id=x['id'],name=x['name'],kind='skill',roles=list(dict.fromkeys(r[2:].lower() for r in roles)),use=sorted(u[2:].lower() for u in set(a['use'])|set(b['use'])),needs=need,gives=sorted(z[2:].lower() for z in set(a['gives'])|set(b['gives'])),carries_you=move,
        confidence='unclear' if 'low' in(a['confidence'],b['confidence']) else 'ok',proof=a['quote'],note=a.get('note') or b.get('note') or '',agreed=a['role'][:1]==b['role'][:1]))
# ---- the audit: every proposal was read against the game text. Accepted, except that skills locked behind Combo or Glory got their own class.
def apply(file,kind,reject=(),change={},start=1):
    by={(o['kind'],o['name']):o for o in out}
    for i,d in enumerate(L(file),start):
        if i in reject: continue
        o=by[kind,d['name']]; f,v=d['field'],change.get(i,d['should_be'])
        if kind=='support' and f not in('play','when','confidence') and (isinstance(v,list) or str(v).startswith('[')):
            v=v if isinstance(v,list) else json.loads(v.replace("'",'"'))
            o[f]=[dict(zip(('what','how'),w.split(':'))) for w in v] if f=='needs' else v; continue
        if f=='play' and d['name'] in LOCKED: v='charge_first'
        if kind=='skill' and f=='roles': o[f]=list(dict.fromkeys(json.loads(v) if isinstance(v,str) else v)); continue
        if kind=='skill' and f=='needs':
            if ' OR ' in str(v): o[f]=[{'what':w,'how':'any_of'} for w in __import__('re').findall(r'(corpse|charges|enemy_state|other)(?= OR| \(|\[)',v)]; assert len(o[f])==2,(d,o[f])
            else: o[f]=[dict(zip(('what','how'),w.split(':'))) for w in (json.loads(v) if isinstance(v,str) else v)]
            continue
        if kind=='skill' and f=='gives': o[f]=json.loads(v) if isinstance(v,str) else v; continue
        if f in('play','when','confidence','carries_you'): o[f]=v
        elif f=='needs': o['needs']=[{'what':a.split(':')[0].strip(),'how':a.split(':')[1].strip()} for a in v.split(',') if ':' in a]
        else: o[f]=[] if v in('none','') else [z.strip() for z in v.split(',')]
        o['audited']=o.get('audited',[])+[f]
apply('audit_supports.jsonl','support'); apply('audit_skills.jsonl','skill')
# second round. Line numbers count through both files. Rejected, with the reason:
SECOND={3,          # Momentum: the planner checks whether the skill carries you
 19,                # Rip: collecting a Remnant is normal play for every Remnant support
 *range(26,35),     # Culling and Execute: the skill works as before, only the bonus waits; `moment` already says so
 47,                # replaced by 109
 70,71,             # Behead: the effect is clear, only which modifier you get varies
 *range(72,81),*range(82,91),  # Daze, Exposure, Blind, Withered...: ordinary game terms
 107,108,           # Heightened Accuracy II: most of it is always on
 123,124,           # the first audit gave the better reason
 139,141,           # the text conflicts with itself, or names no benefit
 143}               # Overpowering Fury does block its own trigger; Innervate was corrected instead
apply('audit_left.jsonl','support',SECOND,{4:'adjust',5:'adjust'})   # Grounding Rod, Vruun's Aftermath: the skill still works, the bonus needs a partner
apply('audit_consistency.jsonl','support',SECOND,start=91)
apply('audit_skills2.jsonl','skill')
for o in out:
    if o['name']=='Rage III': o['when'],o['reasons']='always',[]   # the Rage is always on, the speed is the extra
# the vague "other" on skills becomes a plain name
names_={o['name']:o for o in L('other_names.jsonl')}; vague=[]
for o in out:
    if o['kind']!='skill': continue
    m=names_.get(o['name'],{'needs_other':[],'gives_other':[]}); have=[n for n in o['needs'] if n['what']=='other']
    if have and m['needs_other']: o['needs']=[n for n in o['needs'] if n['what']!='other']+[{'what':w,'how':have[0]['how']} for w in m['needs_other']]
    if 'other' in o['gives'] and m['gives_other']: o['gives']=[g for g in o['gives'] if g!='other']+m['gives_other']
    if any(n['what']=='other' for n in o['needs']) or 'other' in o['gives'] or bool(have)!=bool(m['needs_other']): vague.append((o['name'],o['needs'],o['gives'],m))
# named links, terms and the context sentence
import links
links.run(out,json.load(open('glossary.json',encoding='utf-8')),{x['id']:x['desc']+' '+' '.join(x['lines']) for x in json.load(open('game_text.json',encoding='utf-8'))})
import partners
partners.run(out)
assert not [o['name'] for o in out for n in o['needs'] if n['what']=='other']
RES={x['id']:x.get('reserve_mult',0) for x in json.load(open('game_text.json',encoding='utf-8'))}
# Outside review by Gemini Carbon, 2026-12-28. Each point was read against the game text. Rejected, with the reason:
#  Rageforged I/II: Rage has its own switch, and the planner now counts Rage at the real rate
#  Lifetap, Atalui's Bloodletting: used only with the Life switch on, and the note says every use hurts
#  Rage III: the Rage is always given, only the extra speed waits. Defensive Stance: entering the stance IS using the skill
#  Splinter Totem I/II: the limit is already in `loses`; Cirel's Cultivation is `adjust` because it needs other Totems nearby
#  Spell Cascade, Gambleshot: your own aim is not lost, only the extra areas or bounces are random
#  Unleash: the text says Seals come "over time", not that casting nonstop gives none. Overchannel: the held skill gets the bonus too
#  Uhtred's: PoB drops the bonus when the support count is wrong, so the damage number already says it
#  Calculated Traps, Planned Fuse: F_NEEDS_DETONATOR already says they need a Detonator
CARBON={'Derange':dict(play='adjust',when='build',note='Every use also costs Energy Shield, as much as its Mana cost.'),
 "Medved's Felling":dict(play='adjust',loses=['G_DEFENCE']),'Prototype Seventeen':dict(play='adjust'),
 'Feeding Frenzy I':dict(play='adjust'),'Feeding Frenzy II':dict(play='adjust'),'Dark Torture':dict(play='adjust'),
 'Loyalty':dict(play='adjust'),"Romira's Requital":dict(play='adjust'),'Minion Instability':dict(play='adjust'),
 'Spectral Twinshot':dict(play='adjust'),'Skitterbots':dict(play='adjust'),'Drain Ailments':dict(play='adjust'),'Electromagnetism':dict(play='adjust'),
 'Impale':dict(play='adjust',loses=['G_BLOCKS_OWN']),'Crystalline Shards':dict(play='adjust',loses=['G_BLOCKS_OWN'],note='Another Attack must collect the Impales.'),
 'Fortress I':dict(play='adjust'),'Fortress II':dict(play='adjust'),
 'Charged Mark':dict(when='build'),'Cleaving Stance':dict(when='build',reasons=['S_COMBO_PLAY'],note='Helps the skills you use from the stance.'),
 "Brutus' Brain":dict(loses=['G_OTHER']),"Hayoxi's Fulmination":dict(flow=['F_COOLDOWN','F_DELAY']),
 'Unleash':dict(note='More repeats if you wait between casts. The less damage is on repeats only.'),
 "Zerphi's Infamy":dict(needs=[{'what':'glory','how':'locked'},{'what':'life','how':'fed'}])}   # fed: other skills must spend it
seen_=set()
for o in out:
    if o['kind']=='support' and o['name'] in CARBON: o.update(CARBON[o['name']]); seen_.add(o['name'])
assert seen_==set(CARBON),set(CARBON)-seen_
# more Spirit for a skill that reserves it; the text never says so, the game data does
for o in out:
    r=RES.get(o['id'],0) if o['kind']=='support' else 0
    if r>0 and not any(n['what']=='spirit' for n in o['needs']): o['note']=(o['note']+' ' if o['note'] else '')+'If the skill reserves Spirit, it reserves %d%% more.'%r
# a benefit that hangs on a resource is never "always on"
for o in out:
    if o['kind']=='support' and o['when'] in('always','average') and any(n['how'] in('bonus','holds') for n in o['needs']): o['when']='build'
PLAY={'free','adjust','charge_first','stops'}; WHEN={'always','average','build','moment'}
for o in out:
    if o['kind']=='skill':  # every skill that uses Glory builds its own, so no other gem has to supply it
        for n in o['needs']:
            if n['what']=='glory': n['how']='self_built'
        assert len(o['roles'])==len(set(o['roles']))>0 and all(n['how'] in('must','bonus','any_of','self_built') for n in o['needs']) and o['carries_you'] in('yes','no','sometimes'),o
for o in out:
    if o['kind']!='support': continue
    assert o['play'] in PLAY and o['when'] in WHEN,o
    lock=any(n['how']=='locked' for n in o['needs']); assert lock==(o['play']=='charge_first'),o
    if any(n['how']=='pays' and n['what'] in('flask','combo','glory') for n in o['needs']): assert o['play']!='free',o
    if any(n['how']=='pays' and n['what'] in('energy_shield','runic_ward') for n in o['needs']): assert o['play']!='free',o   # no switch for these on the screen
    assert all(n['how'] in('pays','bonus','holds','locked','fed') for n in o['needs']),o
    if set(o['flow'])&{'F_MOVE','F_LOCKOUT','F_NEEDS_DETONATOR'}: assert o['play']!='free',o
# supports on the in-game test list: the app shows a notice until the player's result is in tested_in_game.json
done=json.load(open('tested_in_game.json',encoding='utf-8'))
for o in out:
    if o['kind']=='support': o['needs_test']=(o['play'] in('stops','charge_first') or o['name'] in('Rageforged I','Rageforged II')) and o['name'] not in done
flag={o['name'] for o in out if o.get('needs_test')}; assert len(flag|set(done))==21 and not flag&set(done),(len(flag),flag)
lines_=lambda v:'[\n'+',\n'.join(json.dumps(x,ensure_ascii=False,separators=(',',':')) for x in v)+'\n]\n'   # one gem per line, so a change is easy to see
open('../gem_classes.json','w',encoding='utf-8',newline='\n').write(lines_(out))
json.dump(links.LEADS_TO,open('../gem_links.json','w',encoding='utf-8',newline='\n'),indent=1)
if __name__=='__main__':
    from collections import Counter
    s=[o for o in out if o['kind']=='support']; k=[o for o in out if o['kind']=='skill']
    print(Counter(o['play'] for o in s),'needs',Counter(n['how'] for o in s for n in o['needs']),'sometimes',sum(o['when']!='always' for o in s),'loses',sum(bool(o['loses']) for o in s),'unclear',sum(o['confidence']=='unclear' for o in s),sum(o['confidence']=='unclear' for o in k))
    print('plain',sum(o['play']=='free' and o['when']=='always' and not o['loses'] and not [n for n in o['needs'] if n['what']!='spirit'] and o['confidence']=='ok' for o in s))
    print(Counter(z for o in s for z in o['reasons']+o['flow']+o['loses']))
    print('STATES NO GEM CAUSES',links.check(out)); print('with context',sum(bool(o['context']) for o in out),'| still unclear',[o['name'] for o in out if o['confidence']=='unclear'])
    print('STILL VAGUE',vague); given={g for o in k for g in o['gives']}; print('NEEDED BUT NO SKILL GIVES IT',sorted({n['what'] for o in k for n in o['needs'] if n['how']!='self_built'}-given))
    print(Counter(n['how'] for o in k for n in o['needs']),Counter(o['carries_you'] for o in k))
    print(Counter(o['when'] for o in s)); from first_guess import classify
    print('RULES SAY, LABEL DOES NOT:')
    for o,x in zip(s,SUP):
        r=classify(x); miss=[c for c in r if (c[0]=='F' and not o['flow'] and o['play']=='free') or (c[0]=='R' and not o['needs']) or (c[0]=='G' and not o['loses'])]
        if miss: print(' ',o['name'],{c:r[c][:110] for c in miss})
    print('COOLDOWN FIELD:',[(x['name'],x['cooldown'],o['play']) for o,x in zip(s,SUP) if x.get('cooldown')])
