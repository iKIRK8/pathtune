"""Release gate. python check_new_gems.py new_game_text.json new_glossary.json
Compares fresh game text with the text every label was made from. Exit 1 while any gem is new, changed, or has no valid label."""
import json,os,re,sys
sys.argv[1:]=map(os.path.abspath,sys.argv[1:]); os.chdir(os.path.dirname(os.path.abspath(__file__)))
from collections import Counter
from first_guess import classify
key=lambda x:json.dumps([x['name'],x['desc'],x['lines'],x.get('cooldown'),x.get('cost'),x.get('reserve'),x.get('cost_mult'),x.get('reserve_mult'),x['extra']],sort_keys=True)
tmpl=lambda l:re.sub(r'[\d.,+%-]+','#',l.lower())
def vocab(gems):
    v=Counter()
    for x in gems:
        for w in set(re.findall(r"[a-z']{4,}",' '.join([x['desc'],*x['lines']]).lower())): v[w]+=1
    return v
def funnel(old,new,labels):
    O={x['id']:x for x in old}; v=vocab(old); T={tmpl(l) for x in old for l in x['lines']}; res=[]
    for x in new:
        o=O.get(x['id'])
        if o and key(o)==key(x) and x['id'] in labels: continue
        res.append(dict(name=x['name'],why='new' if not o else 'text changed' if key(o)!=key(x) else 'no label',
            guess=sorted(classify(x)) if x['support'] else [], new_lines=[l for l in x['lines'] if tmpl(l) not in T],
            new_words=sorted({w for w in re.findall(r"[a-z']{4,}",' '.join([x['desc'],*x['lines']]).lower()) if not v[w]})))
    return res,[i for i in O if i not in {x['id'] for x in new}]
def terms_changed(old,new):
    """Gems whose own text is the same, but the game now explains one of their terms differently."""
    ch={k for k,t in old['terms'].items() if new['terms'].get(k,{}).get('text')!=t['text']}
    return {k:[i for i,v in old['gems'].items() if k in v] for k in sorted(ch)}
if __name__=='__main__':
    glos=json.load(open('glossary.json',encoding='utf-8'))
    old=json.load(open('game_text.json',encoding='utf-8')); lab={o['id'] for o in json.load(open('../gem_classes.json',encoding='utf-8'))}
    if len(sys.argv)>1:
        res,gone=funnel(old,json.load(open(sys.argv[1],encoding='utf-8')),lab)
        for r in sorted(res,key=lambda r:-len(r['new_words'])): print(r['why'].upper(),r['name'],'| first guess:',r['guess'] or 'nothing','| never seen words:',r['new_words'] or '-','| never seen lines:',r['new_lines'][:3] or '-')
        assert len(sys.argv)>2,'also give the new glossary: python context.py new_glossary.json'
        tc=terms_changed(glos,json.load(open(sys.argv[2],encoding='utf-8')))
        for k,v in tc.items(): print('TERM CHANGED',k,'| gems to review:',len(v))
        print(len(res),'to review,',len(gone),'removed,',len(tc),'terms changed'); sys.exit(bool(res or tc))
    # self-check
    import copy
    assert funnel(old,old,lab)==([],[])
    n=copy.deepcopy(old); s=[x for x in n if x['support']]
    s[0]['lines']=s[0]['lines'][:-1]+[re.sub(r'\d+','77',s[0]['lines'][-1])]          # one number changed
    s[1]['cooldown']=9                                                                 # hidden cooldown added
    s[3]['reserve_mult']=55                                                            # hidden Spirit price added
    n.append(dict(s[2],id='x',name='Made Up',desc='Supports Attacks you use yourself.',lines=['Supported Skills require 20 Zeal to use','Supported Skills deal 60% more Damage']))
    r,g=funnel(old,n[1:] if n[0] not in s[:4] else n,lab); w={z['name']:z for z in r}
    assert {s[0]['name'],s[1]['name'],s[3]['name'],'Made Up'}==set(w),set(w)
    assert 'zeal' in w['Made Up']['new_words'] and w['Made Up']['new_lines'],w['Made Up']
    # how well would today's words have pointed at every 'stops' or 'locked' support if it were new?
    L={o['id']:o for o in json.load(open('../gem_classes.json',encoding='utf-8'))}; hard=[x for x in old if x['support'] and (L[x['id']]['play'] in('stops','charge_first') or any(q['how']=='locked' for q in L[x['id']]['needs']))]
    seen=[]; 
    for x in hard:
        z,_=funnel([y for y in old if y['id']!=x['id']],old,lab); z=[q for q in z if q['name']==x['name']][0]
        seen.append((x['name'],bool({c for c in z['guess'] if c[0] in 'FR'}),bool(z['new_lines'])))
    print('stopped by the gate',len(seen),'of',len(hard),'| rule guess right',sum(a[1] for a in seen),'| rule guess missed:',[a[0] for a in seen if not a[1]])
    g2=copy.deepcopy(glos); g2['terms']['AncestralBoost']['text']=g2['terms']['AncestralBoost']['text'].replace('30%','20%')
    tc=terms_changed(glos,g2); assert terms_changed(glos,glos)=={} and list(tc)==['AncestralBoost'] and len(tc['AncestralBoost'])>=10,tc
    print('self-check passed')
