import os
for fn in ['manifest.json', 'sw.js', 'icon.svg', 'kora-api.js']:
    if os.path.exists(fn):
        txt = open(fn, encoding='utf-8', errors='replace').read()
        print(f"=== {fn} ({len(txt)} bytes) ===")
        print(txt[:1500])
        print()
    else:
        print(f"=== {fn}: NOT FOUND ===")