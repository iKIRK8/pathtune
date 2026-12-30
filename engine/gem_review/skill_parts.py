"""Makes engine/skill_parts.json from part_review.jsonl: the parts of a skill that hit one enemy on every use, for skills where
that is not only the first part. A part counts when the review is sure or fairly sure that it always hits, or when it is damage
over time that one use keeps up (PoB's number then does not grow with speed). Hits of skills that wait on a timer are left out: a cap on
how many can wait means they may not land on every use. `python skill_parts.py`; with `check` it only compares."""
import json,os,sys
H=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.join(H,'..','skill_parts.json')
def counts(s,p):
    if p['sure']=='not sure': return False
    if p['only_over_time']: return p['kind'] in('always','ground or repeat') and not p['grows_with_speed']
    return p['kind']=='always' and not s['waits_ms']
out={}
for l in open(os.path.join(H,'part_review.jsonl'),encoding='utf-8'):
    s=json.loads(l); ok=[p['label'] for p in s['parts'] if counts(s,p)]
    if ok and ok!=[s['parts'][0]['label']]: out[s['id']]=ok
text=json.dumps(out,indent=1,sort_keys=True)+'\n'
if sys.argv[1:]==['check']: assert open(OUT,encoding='utf-8').read()==text,'skill_parts.json is out of date'
else: open(OUT,'w',encoding='utf-8',newline='\n').write(text)
print(len(out),'skills count more than their first part')
