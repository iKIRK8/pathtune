"""Which kind of skill each 'partner_skill' need means, from the gem's own text.
A gem has a list of requirements; every one must be met. Each requirement lists choices; one is enough.
A choice is PoB skill types that must all be there; '!' = must not have it; 'weapon:X' = the skill works with that weapon."""
import os; os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json,re,glob
P={
 'Ancestral Cry':[['Attack Strike','Attack Slam']],
 'Archmage':[['Spell Hit !Channel']],
 'Arctic Howl':[['Attack']],
 'Barrage':[['Barrageable']],
 'Briarpatch':[['Attack Hit'],['Spell']],
 'Charged Staff':[['Attack weapon:Quarterstaff']],
 'Contagion':[['Chaos DamageOverTime','AppliesCurse']],
 'Contingency Plan':[['ThrowsTrap']],
 'Defiance Banner':[['Attack']],'Dread Banner':[['Attack']],'War Banner':[['Attack']],
 'Earthshatter':[['Warcry']],'Forge Hammer':[['Warcry']],
 'Echoing Strikes':[['Attack Strike']],
 'Elemental Conflux':[['Hit Fire','Hit Cold','Hit Lightning']],
 'Emergency Reload':[['CrossbowAmmoSkill']],
 'Ferocious Roar':[['Attack']],
 'Fortifying Cry':[['Attack ShieldSkill']],
 'Ice-Tipped Arrows':[['Barrageable !Sustained']],
 'Infernal Cry':[['Attack Melee']],'Intimidate':[['Attack Melee']],
 'Living Bomb':[['Hit','DamageOverTime']],
 'Lunar Blessing':[['Attack Melee Wolf']],
 'Mana Tempest':[['Spell Hit']],
 'Mantra of Destruction':[['Attack weapon:Quarterstaff']],
 'Molten Forge':[['Slam']],
 'Orb of Storms':[['Spell']],
 'Raging Spirits':[['Spell Fire']],'Spirits of Solerai':[['Spell Fire']],
 'Sandblast':[['Attack Hit']],
 'Savage Fury':[['Attack Shapeshift']],
 'Seismic Cry':[['Slam']],'Volcanic Fissure':[['Slam']],'Volcano':[['Slam']],
 'Shard Scavenger':[['CrossbowAmmoSkill','Grenade']],
 'Shock and Awe':[['Attack']],
 'Slicing Winds':[['Attack weapon:Sword']],
 'Tornado Shot':[['Attack Projectile']],'Toxic Domain':[['Attack Projectile']],
 'Trail of Caltrops':[['Travel']],
 'Trinity':[['Hit Fire','Hit Cold','Hit Lightning']],
 'Whispers of the Damned':[['Attack','Chaos']],
}
# supports whose need was called "other"
SUPPORT={"Atziri's Impatience":'energy_shield','Derange':'energy_shield','Beguiling Shades':'shade','Dark Torture':'darkness','Inner Rage':'darkness',"Olroth's Conviction":'runic_ward',"Olroth's Hubris":'runic_ward'}
def fits(choice,types,weapons):
    for w in choice.split():
        if w[0]=='!': ok=w[1:] not in types
        elif w.startswith('weapon:'): ok=any(w[7:] in x for x in weapons)
        else: ok=w in types
        if not ok: return False
    return True
def partners(gem,skills):
    """For each requirement, the other skills that meet it. An always-on skill, such as a Herald, is never one you use."""
    return [[n for n,(t,w) in skills.items() if n!=gem and 'HasReservation' not in t and any(fits(c,t,w) for c in req)] for req in P[gem]]
def weapons():
    W={}
    for f in glob.glob('../../vendor/PathOfBuilding-PoE2/src/Data/Skills/act_*.lua'):
        for b in re.split(r'\nskills\["',open(f,encoding='utf-8').read())[1:]:
            n=re.search(r'\n\tname = "([^"]+)"',b); w=re.search(r'\n\tweaponTypes = \{(.*?)\n\t\}',b,re.S)
            if n and w: W.setdefault(n[1],set()).update(re.findall(r'\["([^"]+)"\] = true',w[1]))
    return W
def run(out):
    for o in out:
        if o['kind']=='support':
            for n in o['needs']:
                if n['what']=='other': n['what']=SUPPORT[o['name']]
            continue
        has=any(n['what']=='partner_skill' for n in o['needs'])
        assert has==(o['name'] in P),(o['name'],'partner skill without a kind')
        if has: o['partner']=P[o['name']]
        if o['name']=='Trail of Caltrops':   # dodge OR a Travel skill
            for n in o['needs']:
                if n['what'] in('dodge','partner_skill'): n['how']='any_of'
if __name__=='__main__':
    W=weapons(); S={x['name']:(set(x['types']),W.get(x['name'],set())) for x in json.load(open('game_text.json',encoding='utf-8')) if not x['support']}
    known={t for t,_ in S.values() for t in t}
    for g,reqs in P.items():
        for c in ' '.join(sum(reqs,[])).split(): assert c.startswith('weapon:') or c.lstrip('!') in known,(g,c)
        L=partners(g,S); assert all(L),(g,'nothing fits'); print(f"{g}: "+' AND '.join(f"{len(l)} ({', '.join(l[:7])})" for l in L))
    has=lambda g,n,i=0:n in partners(g,S)[i]
    assert has('Archmage','Arc') and not has('Archmage','Arctic Armour') and not has('Archmage','Barrage')
    assert has('Mantra of Destruction','Ice Strike') and not has('Mantra of Destruction','Cyclone')
    assert has('Slicing Winds','Cyclone') and not has('Slicing Winds','Boneshatter') and not has('Slicing Winds','Herald of Ash')
    assert has('Raging Spirits','Fireball') and not has('Raging Spirits','Ice Nova') and not has('Raging Spirits','Infernal Cry')
    assert has('Barrage','Lightning Arrow') and not has('Barrage','Fireball') and has('Forge Hammer','Infernal Cry') and has('Sandblast','Cyclone') and not has('Sandblast','Sandblast')
    print('partners self-check passed')
