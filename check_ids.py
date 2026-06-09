import re
c = open("static/index.html", encoding="utf-8").read()
ids = re.findall(r'id="([^"]+)"', c)
dupes = [i for i in ids if ids.count(i) > 1]
if dupes:
    for d in set(dupes):
        print("Duplicate:", d)
else:
    print("No duplicate IDs")
print("Unique IDs:", len(set(ids)))
