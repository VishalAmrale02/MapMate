# Claim ALL waiting Compare jobs at once and prepare them in parallel. usage: python3 claimc.py <workroot> [max=25]
# Prints one JSON line per claimed job: {"id","file_name","W","attempt","batches":[...]} (or "failed": reason), then DONE <n>.
# Only env=compare jobs; file uploads (live / preview) are never touched by this script.
import json, os, sys, subprocess
from concurrent.futures import ThreadPoolExecutor
root = sys.argv[1]; mx = int(sys.argv[2]) if len(sys.argv) > 2 else 25
here = os.path.dirname(os.path.abspath(__file__))
env = dict(os.environ, AUDIT_ENVS='compare')
def claim_all():   # several claimers at once; claim.py's conditional update makes sure each job is taken only once
    got = []
    while len(got) < mx:
        r = subprocess.run([sys.executable, os.path.join(here, 'claim.py'), root], capture_output=True, text=True, env=env)
        out = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else 'NONE'
        if out == 'NONE' or not out.startswith('{'): break
        got.append(json.loads(out))
    return got
with ThreadPoolExecutor(max_workers=6) as ex:
    jobs = [j for part in ex.map(lambda _: claim_all(), range(6)) for j in part]   # every claimed job is prepared and returned (none is dropped)
def prep(j):
    if j.get('attempt', 1) > 3:
        subprocess.run([sys.executable, os.path.join(here, 'finalize.py'), j['W'], 'audit was restarted too many times'], capture_output=True, text=True)
        return {**j, 'failed': 'restarted too many times'}
    r = subprocess.run([sys.executable, os.path.join(here, 'prep.py'), j['W']], capture_output=True, text=True, cwd=here)
    lines = [x.strip() for x in r.stdout.splitlines() if x.strip()]
    if r.returncode or any('FAILED' in x for x in lines): return {**j, 'failed': (lines or [r.stderr.strip()[-200:]])[-1]}
    try: b = [x['batch'] for x in json.load(open(os.path.join(j['W'], 'batches.json')))]
    except Exception as e: return {**j, 'failed': f'no batches: {e}'}
    return {**j, 'batches': b, 'prep': lines[-1] if lines else ''}
with ThreadPoolExecutor(max_workers=8) as ex:
    for res in ex.map(prep, jobs): print(json.dumps(res))
print('DONE', len(jobs))
