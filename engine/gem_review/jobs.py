"""Every skill needs something that explains its job: a `gives` token, or a role. Exits 1 when one has neither and nobody reviewed it."""
import json, os, sys
# Read against the game text on 2026-12-31. "Why its role is enough": it hands nothing to other skills.
REVIEWED = {
 'it deals the damage itself, or sets off a skill that does': "Ancestral Warrior Totem; Cluster Grenade; Cross Slash; Elemental Sundering; Eviscerate; Explosive Grenade; Hammer of the Gods; Hexblast; Iron Ward; Magnetic Salvo; Mortar Cannon; Nightmare; Sandblast; Shield Charge; Shockwave Totem; Siege Ballista; Spell Totem; Weaver's Trap",
 'its minions deal the damage; the token "minion" means skeletons that other skills use up': "Raging Spirits; Raise Zombie; Rhoa Mount; Spirits of Solerai",
 'Path of Building has no steady number for it, so it stays "Not measured"': "Barrier Invocation; Briarpatch; Cast on Critical; Cast on Dodge; Cast on Elemental Ailment; Cast on Minion Death; Elemental Invocation; Feral Invocation; Herald of Ice; Herald of Thunder; Projected Mirage; Reaper's Invocation; Seething Metal",
 'it moves you, or brings minions back': "Blink; Grim Feast",
}
sys.stdout.reconfigure(encoding='utf-8')
G = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'gem_classes.json'), encoding='utf-8'))
found = {g['name'] for g in G if g['kind'] == 'skill' and not g['gives'] and not {'main', 'defence'} & set(g['roles'])}
known = {n.strip() for names in REVIEWED.values() for n in names.split(';')}
for name in sorted(found - known): print('NOT REVIEWED', name)
for name in sorted(known - found): print('NO LONGER NEEDED HERE', name)
print(len(found), 'skills hand nothing to others,', len(found & known), 'reviewed')
sys.exit(1 if found != known else 0)
