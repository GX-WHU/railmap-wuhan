"""Choose joined OSM tracks at route boundaries instead of nearest parallel ways."""
# (start way, end way, allowed named lines). An unnamed station segment is
# allowed only if the path can reach it through actual shared railway nodes.
BASE = {
    ("信阳东向","横店东"): (904136614,470245622,"京广高速线"),
    ("红安西向","横店东"): (549981862,130330348,"沪蓉线"),
    ("汉口","新墩"): (771078615,229763328,"沪蓉线"),
    ("汉西","新墩"): (231705105,229772497,"京广线 汉西联络线 汉丹线 站线"),
    ("汉口","汉西"): (771178959,231705105,"京广线 汉口汉西联络线 汉西联络线 站线"),
}

# The original edge is still needed for traffic in the opposite direction.
# A reverse-only edge is recorded in the same orientation as its counterpart
# where possible. At 汉西, trains to 新墩 must stay on the original alignment.
ALTERNATES = [
    ("汉西","新墩",231705105,229763328,"京广线 汉西联络线 汉丹线 沪蓉线 站线",["高桥所"],False),
    ("汉西","武昌",470700980,230467044,"京广线",["汉口","丹水池"],True),
    ("丹水池","孝感向",859784458,837491350,"京广线",None,True),
    ("丹水池","麻城向",859784458,334931678,"麻武线 京广线 京广货线联络线 站线",None,True),
    ("肖马杨","武汉",427434951,470024606,"滠武线 武九客专线 站线",None,True),
]
