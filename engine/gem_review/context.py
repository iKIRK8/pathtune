"""Gives every gem the game's own explanation of the terms its text uses.
Reads PoB 2's KeywordPopups.lua (the pop-ups you see in the game) and the hidden skills that gems trigger.
python context.py [new_glossary.json]. Writes glossary.json: {"terms": {key: {name, text, source}}, "gems": {gem id: [keys]}}"""
import os,sys; sys.argv[1:]=map(os.path.abspath,sys.argv[1:]); os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json,re,glob
SRC='../../vendor/PathOfBuilding-PoE2/src/Data/'
def clean(d):
    d=re.sub(r'\\13|\\\n|\\r|\\n',' ',d).replace('\\"','"'); d=re.sub(r'\[(?:[^\]|]*\|)?([^\]]*)\]',r'\1',d)
    return ' '.join(re.sub(r'<[^>]*>|[{}]','',d).split())
STR=r'"((?:[^"\\]|\\.|\\\n)*)"'
raw=open(SRC+'KeywordPopups.lua',encoding='utf-8').read()
terms,alias={},{}
for key,desc,name in re.findall(r'\t\["(\w+)"\] = \{\n\t\t\["description"\] = '+STR+r',\n\t\t\["name"\] = '+STR,raw):
    if clean(desc): terms[key]={'name':clean(name),'text':clean(desc),'source':'game pop-up'}
# a term's own name first, then words the game itself links to a pop-up
def add(w,k):
    w=w.lower(); alias.setdefault(w,k)
    alias.setdefault(w[:-1] if w.endswith('s') and not w.endswith('ss') else w+'s',k)
for k,t in terms.items(): add(t['name'],k)
for k in terms: add(re.sub(r'(?<=[a-z])(?=[A-Z])',' ',k),k)
for f in [SRC+'KeywordPopups.lua',*glob.glob(SRC+'StatDescriptions/*.lua')]:
    for key,word in re.findall(r'\[(\w+)\|([^\]|]+)\]',open(f,encoding='utf-8').read()):
        if key in terms: alias.setdefault(word.lower(),key)
# hidden skills that gems trigger
for f in glob.glob(SRC+'Skills/*.lua'):
    for block in re.split(r'\nskills\["',open(f,encoding='utf-8').read())[1:]:
        n=re.search(r'\n\tname = '+STR,block); d=re.search(r'\n\tdescription = '+STR,block)
        if n and d and 'hidden = true' in block[:3000] and len(n[1])>4:
            key='skill:'+n[1]; terms.setdefault(key,{'name':n[1],'text':clean(d[1]),'source':'PoB skill data'}); alias.setdefault(n[1].lower(),key)
alias['pacified']='Pacify'; alias['perfection']='PerfectionBuff'
SKIP={'activated','effect','type','element','elemental','modifiers','modifier','magic','normal','rare','unique','cast','inflicted','extra','weapon','monster','deadly','total','return','all damage','converts','convert','converted','magnitude','magnitudes','gaining','gained','hitting','raised','crystal','ignore','maximum','limit','links','conditional','boost','recently','hit','skill','attack','spell','enemy','damage','fire','cold','lightning','physical','chaos','melee','projectile','minion','use','more','life','mana','buff','debuff','recently','level','quality','gain','area of effect','critical hit','strike','slam','support'}
words=sorted((w for w in alias if len(w)>3 and w not in SKIP and w+'s' not in SKIP and w.rstrip('s') not in SKIP),key=len,reverse=True)
rx=re.compile(r'\b(?:'+'|'.join(map(re.escape,words))+r')\b',re.I)
gems={}
for x in json.load(open('game_text.json',encoding='utf-8')):
    t=x['desc']+' | '+' | '.join(x['lines']); keys=dict.fromkeys(alias[m.lower()] for m in rx.findall(t))
    keys=[k for k in keys if x['support'] or terms[k]['name']!=x['name']]
    if keys: gems[x['id']]=keys
used={k for v in gems.values() for k in v}
if __name__=='__main__':
    import sys
    json.dump({'terms':{k:terms[k] for k in sorted(used)},'gems':gems},open(sys.argv[1] if len(sys.argv)>1 else 'glossary.json','w',encoding='utf-8'),indent=1,ensure_ascii=False)
    print('terms used',len(used),'gems with context',len(gems))
