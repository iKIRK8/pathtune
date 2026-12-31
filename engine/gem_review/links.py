"""Names every link between gems and adds the context sentence. Called by build.py. Two readers; reader A unless a line below says otherwise."""
import os; os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json
L=lambda f:{(d['kind'],d['name']):d for d in map(json.loads,open('readers/'+f,encoding='utf-8'))}
A,B=L('links_A.jsonl'),L('links_B.jsonl')
# one state brings the other with it, so gems name only the first
LEADS_TO={'armour_break':['fully_broken_armour'],'wind_blade':['dismembered'],'stun_buildup':['light_stun','primed_stun','heavy_stun'],'freeze':['primed_freeze','chill','elemental_ailment','any_ailment'],'electrocute':['primed_electrocute','any_ailment'],
 'shock':['elemental_ailment','any_ailment'],'ignite':['elemental_ailment','any_ailment'],'chill':['elemental_ailment','any_ailment'],'poison':['chaos_dot','any_ailment'],'bleed':['any_ailment'],
 'shocked_ground':['shock','elemental_ground'],'chilled_ground':['chill','elemental_ground'],'ignited_ground':['ignite','elemental_ground'],'blood_stance':['stance'],'sand_stance':['stance']}
RENAME={'x:bolts':'crossbow_bolts','x:blood_soaked':'blood_stance','x:sand_ingrained':'sand_stance','x:forged_in_flame':'buff_attack','x:projectile_buff':'buff_projectile'}
USE_B={'Atmospheric Mana','Open Wound','Open Wound II','Punch Through','Selfless Remnants','Arctic Howl','Concussive Trap','Fragmentation Rounds','Glacial Cascade','Snap','Freezing Mark','Voltaic Mark',
 'Cluster Trap','Explosive Spear','Storm Lance','Overwhelming Presence',"Viper's Bite",'Ancestral Advantage',"Rakiata's Flow"}
PRIMED={'Arctic Howl':'primed_freeze','Wave of Frost':'primed_freeze','Neural Overload':'primed_electrocute'}   # every other "primed" is Primed for Stun
ALSO={'Coursing Current':['drenched'],'Compound Fracture':['bleed'],'Stormfire':['ignite']}   # needs this state as well
CLEAR={ # settled from PoB's skill data or poe2db after the readers had finished
 'Fury of the Mountain':'Costs Mana only. It builds Rage and does not spend it.',
 'Hulking Minions':'Minions get 20% more Life, damage and size, but cost 30% more Spirit.',
 'Magnetic Salvo':'Missiles still hit without lingering bolts, but the larger explosion needs them.',
 "Tangmazu's Thurible":'Companions get 20% more Life, damage and size, plus defences copied from yours.',
 'Soul Extraction':'Deals about ten times more damage while the target has Decay, and uses the Decay up, so another skill must keep applying it.'}
UNCLEAR={"Ahn's Citadel":'No damage penalty since 0.4.0. How the fissure changes the shape of the wall is not explained anywhere we looked.',
 "Amanamu's Tithe":'Gives a random Abyssal monster modifier for 20 seconds. Which ones is not listed.',
 'Danse Macabre':'Needs a second skeleton. The game data calls that skeleton "consumed", so it is probably lost.',
 'Bone Offering':'Shields your minions, not you. Whether the skeleton on the spike is lost is not stated.',
 'Tame Beast':'Catches a Rare Beast, then becomes a companion gem. What it is worth depends on the beast.',
 'Controlled Hazard':'Hazards wait at least 3 seconds. The game text names no benefit.'}
CHANGE=[('Corrosion','when','build'),('Decay','when','build'),('Decaying Hex','when','build'),('Font of Anger','when','build'),('Dismember I','when','moment'),('Dismember II','when','moment'),('Sharpened Blades','when','moment'),
 ("Helbrym's Hide",'when','moment'),("Khatal's Rejuvenation",'when','average'),("Wind Blades",'when','average'),('Excision','play','adjust'),('Hulking Minions','play','adjust'),
 ('Vampirism','gives',['life']),("Silas' Hunger",'gives',['life']),("Uhtred's Rite",'gives',['flask_charges']),("Sevira's Malice",'gives',['corrupted_blood']),
 ('Flame Breath','gives+',['detonator']),('Frost Bomb','gives-',['elemental_ground','chilled_ground']),('Iron Ward','gives',[]),('Plasma Blast','gives',[]),('Oil Barrage','gives+',['detonatable']),('Skeletal Sniper','gives+',['poison']),("Wind Serpent's Fury",'gives+',['knockback']),
 ('Shield Charge','roles',['move','burst']),('Grim Feast','roles',['utility'])]
NEEDS={'Mysticism I':[('energy_shield','pays')],'Mysticism II':[('energy_shield','pays')],'Skeletal Sniper':[('detonator','bonus')],'Explosive Shot':[('grenade','bonus')]}
MUST={'Freezing Mark','Voltaic Mark'}   # a Mark only pays off once it Activates
def reaches(gives):
    """Everything these gives can lead to."""
    can=set(); todo=list(gives)
    while todo:
        g=todo.pop()
        if g not in can: can.add(g); todo+=LEADS_TO.get(g,[])
    return can
def run(out,glossary,text):
    names=lambda v:[RENAME.get(g,g.removeprefix('x:')) for g in v]
    for o in out:
        k=(o['kind'],o['name']); o['terms']=glossary['gems'].get(o['id'],[]); o['context']=''; o['needs_state']=[]; o['also_state']=ALSO.get(o['name'],[])
        if k in A:
            a,b=A[k],B[k]; r=b if o['name'] in USE_B else a
            seen=set()
            for n in r.get('needs') or []:
                s=RENAME.get(n['state'],n['state'].removeprefix('x:'))
                if s=='primed': s=PRIMED.get(o['name'],'primed_stun')
                if s not in seen and s not in('gas_cloud',): seen.add(s); o['needs_state'].append({'state':s,'by':n['by']})
            g=names(r.get('gives') or [])
            if r.get('gives') is not None or {'other','debuff'}&set(o['gives']):
                old=[x for x in o['gives'] if x not in('other','debuff') and not (x=='buff' and any(y.startswith('buff_') or y=='minion_buff' for y in g))]
                g=list(dict.fromkeys(old+g)); o['gives']=[x for x in g if not any(x in LEADS_TO.get(y,[]) for y in g if y in('armour_break','stun_buildup') or x=='elemental_ground')]
            o['context']=a.get('context') or b.get('context') or ''
            if 'clear' in a: o['confidence']='ok' if a['clear'] and b.get('clear') else 'unclear'
        if o['name'] in CLEAR: o['confidence'],o['context']='ok',CLEAR[o['name']]
        if o['name'] in UNCLEAR: o['confidence'],o['context']='unclear',UNCLEAR[o['name']]
        for n,f,v in CHANGE:
            if n!=o['name']: continue
            if f=='gives+': o['gives']=list(dict.fromkeys(o['gives']+v))
            elif f=='gives-': o['gives']=[x for x in o['gives'] if x not in v]
            else: o[f]=v
        if o['kind']=='skill' and 'Empowers' in text[o['id']]: o['gives']=list(dict.fromkeys(o['gives']+['empowered']))
        o['needs']+=[{'what':w,'how':h} for w,h in NEEDS.get(o['name'],[])]
        if o['name'] in('Siege Cascade','Explosive Shot'): o['needs']=[n for n in o['needs'] if n['what']!='enemy_state']; o['needs_state']=[]
        if o['name']=="Helbrym's Hide": o['reasons']=sorted(set(o['reasons'])|{'S_ENEMY_HITS_YOU'})
        if o['name'] in MUST:
            for n in o['needs']:
                if n['what']=='enemy_state': n['how']='must'
        assert not {'other','debuff'}&set(o['gives']),(o['name'],o['gives'])
        assert bool(o['needs_state'])>=any(n['what']=='enemy_state' for n in o['needs']),(o['name'],'enemy state without a name')
def check(out):
    """Every named state must be one some gem can cause, or one we know no gem causes."""
    can=reaches(g for o in out for g in o['gives'])
    NOT_A_GEM={'low_life','full_life','rare_enemy','cullable','hit','surrounded'}
    return sorted({n['state'] for o in out for n in o['needs_state'] if n['state'] not in can|NOT_A_GEM}|{s for o in out for s in o['also_state'] if s not in can})
if __name__=='__main__':
    import re
    G={(o['kind'],o['name']):o for o in json.load(open('../gem_classes.json',encoding='utf-8'))}; g=json.load(open('glossary.json',encoding='utf-8')); web=json.load(open('web_facts.json',encoding='utf-8'))
    feeds=lambda skill,support:bool({n['state'] for n in G['support',support]['needs_state']}&reaches(G['skill',skill]['gives']))
    # the right state feeds a support, a different state does not
    assert feeds('Frostbolt','Biting Frost I') is False and feeds('Permafrost Bolts','Biting Frost I') and not feeds('Stormcaller Arrow','Biting Frost I')
    assert feeds('Rake','Bloodthirst') and not feeds('Viper Strike','Bloodthirst') and feeds('Viper Strike',"Arakaali's Lust")
    assert feeds('Rolling Slam','Compound Fracture') and G['support','Compound Fracture']['also_state']==['bleed']
    # every number in a context sentence is in the game text, a term or a web fact
    bad=[]
    T={x['id']:x for x in json.load(open('game_text.json',encoding='utf-8'))}
    for o in G.values():
        x=T[o['id']]; src=' '.join([x['desc'],*x['lines'],*(g['terms'][t]['text'] for t in o['terms']),web.get(o['name'],[''])[0]])
        miss=set(re.findall(r'\d+(?:\.\d+)?',o['context']))-set(re.findall(r'\d+(?:\.\d+)?',src))
        if miss: bad.append((o['name'],sorted(miss),o['context']))
    # sums and numbers from a neighbouring term, each checked by hand against the pop-ups. A new or changed sentence must be checked again.
    ok=json.load(open('checked_numbers.json',encoding='utf-8'))
    new=[b for b in bad if ok.get(b[0])!=b[2]]; assert not new,new
    print('links self-check passed')
