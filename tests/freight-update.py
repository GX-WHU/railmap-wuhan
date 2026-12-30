"""Offline checks for the local freight updater. Run with python -B tests/freight-update.py."""
from copy import deepcopy
from pathlib import Path
import runpy
import unittest

u = runpy.run_path(str(Path(__file__).resolve().parents[1] / "tools/update_freight.py"))
WH = u["REGION"] == "wuhan"
city, yard = ("武汉", "吴家山") if WH else ("福州", "江阴港")
other = "杜伊斯堡"


def row(day, time):
    d, a = f"2025-01-{day:02d}", f"2025-01-{day+12:02d}"
    return dict(route=city + "-" + other, depart_date=d, depart_time=time, arrive_date=a,
                arrive_time="12:00", days=12, stops=[
                    ["始发站", yard, d, time],
                    ["出境口岸", "阿拉山口", f"2025-01-{day+4:02d}", "05:24"],
                    ["终到站", other, a, "12:00"]])


def feed():
    return dict(dataset="euairc-rail-schedule", generated_at="2025-01-08 10:00", count=3,
                fields=[dict(name=n) for n in u["FIELDS"]], note="北京时间", license="EUAIRC CC BY 4.0",
                records=[row(1,"08:20"), row(5,"08:20"), row(10,"09:20")])


class UpdateTest(unittest.TestCase):
    def setUp(self):
        self.old = u["collect"](feed())
        self.new = deepcopy(self.old)
        self.new["updated"] = "2025-01-09 10:00"

    def merge(self):
        return u["merge"](self.old, self.new)

    def test_rolling_window(self):
        self.new["events"].pop(0)
        self.assertEqual(self.merge()["events"], self.old["events"])
        self.new["events"][0]["time"] = "09:50"
        self.assertRaises(ValueError, self.merge)

    def test_omitted_record(self):
        self.new["events"][1]["date"] = "2025-01-06"
        self.assertRaises(ValueError, self.merge)

    def test_future_plan(self):
        self.new["events"][-1]["time"] = "09:30"
        self.assertEqual(self.merge(), self.new)
        self.new["events"][-1]["date"] = "2025-01-11"
        self.assertRaises(ValueError, self.merge)

    def test_reject_inconsistent_publication(self):
        for stamp in (self.old["updated"],"2025-01-07 13:02"):
            self.new["updated"] = stamp
            self.new["events"][-1]["time"] = "10:00"
            self.assertRaises(ValueError, self.merge)
        self.new["events"].clear()
        self.assertRaises(ValueError, self.merge)

    def test_checks(self):
        for key, value in (("license",""),("note",""),("count",2),("dataset","unknown"),("fields",[])):
            self.assertRaises(ValueError, u["collect"], {**feed(), key:value})
        for idx, value in ((1,"另一站"), (2,"2025-01-02"), (3,"25:00")):
            data = feed()
            data["records"][0]["stops"][0][idx] = value
            self.assertRaises(ValueError, u["collect"], data)
        data = feed()
        data["records"][0]["stops"][1][2] = "2024-12-28"
        self.assertRaises(ValueError, u["collect"], data)
        data = feed()
        data["records"][1] = data["records"][0]
        self.assertRaises(ValueError, u["collect"], data)

    def test_region_and_roundtrip(self):
        self.assertEqual(u["load"](u["encode"](self.old)), self.old)
        self.assertEqual(u["merge"](self.old,self.old), self.old)
        if WH:
            self.assertEqual(u["terminal"]("武汉港站","武汉"),"香炉山")
        foreign = {**self.old, "region":"fujian" if WH else "wuhan"}
        self.assertRaises(ValueError, u["load"], u["encode"](foreign))


if __name__ == "__main__":
    unittest.main()
