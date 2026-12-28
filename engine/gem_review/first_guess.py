import os; os.chdir(os.path.dirname(os.path.abspath(__file__)))
# First guess for a new gem, from its text. It misses about half of the real trade-offs, so it is never shown to a player.
import json,re
ALL=json.load(open('game_text.json',encoding='utf-8'))
SUP=[x for x in ALL if x['support']]; SKL=[x for x in ALL if not x['support']]
def lines(x):
    d=re.sub(r'cannot support[^.]*\.|does not support[^.]*\.','',x['desc'].lower())
    first=re.split(r'(?<=\.)\s',d,1); d=first[1] if len(first)>1 else ''   # first sentence says what it supports
    return [l.lower() for l in x['lines']],d
STATE=r'fr(o|ee)ze|frozen|stunned|bleeding|broken armour|break armour on|cursed|ignited|shocked|poison(ed)? (enem|target)|pinned|electrocuted|blinded|chilled|parried|immobilised|dazed|maimed|marked'
R=[ # code, pattern on one stat line, pattern that cancels it
('F_MOVE',r'after you have moved',None),
('F_COOLDOWN',r'have a (base )?cooldown of|less cooldown recovery|reduced cooldown recovery|-\d+ cooldown use',None),
('F_LOCKOUT',r'unusable for|cannot be used for',None),
('F_RELOAD',r'cannot reload',None),
('F_HOLD',r'gain a seal|perfect(ly)? tim|while stationary',None),
('R_GLORY',r'require \d+ glory|spend.*glory',r'less glory'),
('R_RAGE',r'(spend|consume|expend|lose) .*rage',None),
('R_COMBO',r'require \d+ combo|per combo|combo (count|expended|consumed)|for each combo',None),
('R_CHARGES',r'(consume|expend|spend)s?.*(charge)|per .*charge consumed|if you have a.* charge',r'cannot consume|flask|chance to not|without consuming'),
('R_INFUSION',r'(consume|if you have).*infusion|infusions? consumed',r'cannot consume(?!.*if you have)'),
('R_LIFE',r'sacrifice.*life|cost.*life|lose .*life|life instead of mana|spend.*life|damage .*of (your )?maximum life',r'less .*cost|sacrifice.*minion'),
('R_MANA',r'(more|increased|additional) .*cost|cost .*(more|additional).*mana|cost multiplier',r'efficiency'),
('R_MINION',r'from a nearby minion|sacrifice.*minion|minion.*sacrifice',None),
('R_CORPSE',r'corpse',r'creates? .*corpse|leave'),
('R_FLASK',r'flask',r'grant|gain|recover'),
('S_ENEMY_STATE',r'(against|on|consume|when|if|hit(ting)?|from|enemies|targets?) .*('+STATE+')',r'you |cannot (cause|inflict)'),
('S_ENEMY_LIFE',r'enem.*(low|full) life|low life.*enem|full-life|percentage of their life|cull',None),
('S_MY_STATE',r'(while|if) you (are|have|haven)|used in weapon set|while .*(leeching|surrounded)|recently|in the past',None),
('S_POSITION',r'further than|within \d.*(metre)|isolated|metres? away|distance|closer',r'moved'),
('S_ON_KILL',r'\bon kill|\bkill(ing|s)?\b',None),
('S_CHANCE',r'\d+% chance|between .* (less|more)|lucky|random',r'(critical hit|increased|more|less) chance'),
('S_COMBO_PLAY',r'(damaged|hit) an enemy with a|next .*skill|empower',None),
('S_RAMP',r'every second|for each time|per second.*channel|up to \d+%|each second|after moving',None),
('G_AREA',r'(less|reduced) (aftershock )?area of effect',None),
('G_DURATION',r'(less|reduced).*duration',r'on you|cooldown'),
('G_AILMENT',r'cannot (inflict|cause|ignite|break|apply|freeze|shock|poison|stun|extract)|(less|reduced) (chance to (shock|ignite)|stun buildup)',None),
('G_DAMAGE_TYPE',r'(deal|deals) no |less (elemental|chaos|fire|cold|lightning|physical).*damage',None),
('G_CRIT',r'cannot deal critical|less critical',None),
('G_CONTROL',r'random direction|cannot be triggered|in a circle|in front of you|cannot collide',None),
('G_DEFENCE',r'(less|reduced) (maximum )?life$|damage you take',None),
('G_LIMIT',r'only have one|limit of',None),
('D_LESS_DAMAGE',r'less.*damage(?!.*taken)',r'take .*less'),
('D_SLOWER',r'less (attack|cast|skill) speed|less cast speed',None),
('V_GLORY',r'(generate|gain).*glory',None),('V_RAGE',r'(grant|gain|generate).*rage',None),
('V_CHARGES',r'(grant|gain|generate).*(frenzy|power|endurance) charge',None),('V_INFUSION',r'(grant|gain|create|generate).*infusion',None),
('V_LIFE',r'(leech|recover|gain|recoup).*life',None),('V_MANA',r'(leech|recover|gain).*mana',None)]
def classify(x):
    ls,d=lines(x); out={}
    for l in ls+([d] if not ls else []):
        for part in re.split(r'(?<=use)\s(?=supported)',l):
            for c,p,n in R:
                if re.search(p,part) and not(n and re.search(n,part)): out.setdefault(c,part)
    return out
G={'F':'flow','R':'resource','S':'sometimes','G':'givesup'}
if __name__=='__main__':
    from collections import Counter
    c=Counter(); none=0
    for x in SUP:
        k=classify(x); c.update(list(k)); none+=not k
    print(none,dict(c.most_common()))
