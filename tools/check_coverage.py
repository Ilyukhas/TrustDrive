import sys
from pathlib import Path

totals = {"LF": 0, "LH": 0, "FNF": 0, "FNH": 0, "BRF": 0, "BRH": 0}
included = False
for line in Path(sys.argv[1]).read_text().splitlines():
    key, _, value = line.partition(":")
    if key == "SF":
        included = value.replace("\\", "/").startswith("src/")
    elif included and key in totals:
        totals[key] += int(value)

failed = totals["LF"] == 0
for label, hit, found in [("lines", "LH", "LF"), ("functions", "FNH", "FNF"), ("branches", "BRH", "BRF")]:
    percentage = 100 * totals[hit] / totals[found] if totals[found] else 100
    print(f"{label}: {percentage:.2f}%")
    failed |= percentage < 75
sys.exit(1 if failed else 0)
