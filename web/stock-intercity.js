"use strict";
// The published diagrams list passenger trips, not individual trainsets.
// Keep explicit codes per edition. A slash denotes a number change en route.
// 2026-10-11 (sources/newcity-20261011.txt)
// https://www.wuhan.gov.cn/hdjl/rdhy/202610/t20261009_2858147.shtml
// 2026-12-28 (sources/newcity-20261228.txt)
// https://www.wuhan.gov.cn/zwgk/tzgg/202612/t20261225_2903334.shtml
window.STOCK_INTERCITY = (() => {
  const autumn = {
    "武咸": "S8502 S8522 S8506 S8526 S8510 S8530 S8514 S8534 S8518 S8538 S8524 S8504 S8528 S8508 S8532 S8512 S8536 S8516 S8540 S8520 S8544",
    "武石": "S8601 S8661 S8633 S8663 S8635 S8665 S8607 S8667 S8609 S8641 S8611 S8643 S8602 S8662 S8634 S8664 S8636 S8666 S8608 S8668 S8610 S8642 S8612 S8644",
    "武冈": "S8631 S8603 S8605 S8637 S8639 S8669 S8671 S8673 S8675 S8632 S8604 S8606 S8638 S8640 S8670 S8672 S8674 S8676"
  };
  const winter = {
    "武咸": "C1402 C1422 C1406 C1426 C1410 C1430 C1414 C1434 C1418 C1438 C1424 C1404 C1428 C1408 C1432 C1412 C1436 C1416 C1440 C1420 C1444",
    "武石": "C1451 C1477 C1465 C1479 C1467 C1481 C1457 C1483 C1459 C1473 C1461 C1475 C1452 C1478 C1466 C1480 C1468 C1482 C1458 C1484 C1460 C1474 C1462 C1476",
    "武冈": "C1463 C1453 C1455 C1469 C1471 C1485 C1487 C1489 C1491 C1464 C1454 C1456 C1470 C1472 C1486 C1488 C1490 C1492"
  };
  const trips = {};
  // 武石、武冈 2024-01-24 开通，武咸 2026-04-25 开通。
  // https://www.china-emu.cn/UrbanRails/Line/420171/
  // https://www.china-emu.cn/Trains/Model/CRH6A-A-2.0/
  // https://www.hb-railway.cn/newsCenter/groupNews/202410/t20241002_135616.shtml
  for (const [day, diagram] of Object.entries({
    "2026-11-22": autumn, "2026-12-25": autumn, "2026-12-27": autumn, "2027-01-01": winter
  })) {
    const rows = trips[day] = {};
    for (const [line, numbers] of Object.entries(diagram)) {
      const stock = Object.freeze({
        model: "CRH6A-A(2.0)", cars: 4, reference: true,
        source: "https://www.crrcgc.cc/sfgf/2026-06/05/article_2026060514002651261.html",
        note: line + "新城快线 · 中车四方公布三线采用 CINOVA 2.0。按单组 4 辆绘制，当日车组号及是否重联待核。"
      });
      for (const code of numbers.split(" ")) rows[day + "_" + code] = stock;
    }
  }

  // Other trains on the same routes use conventional national rail stock.
  // Each match requires the same number, endpoints and scheduled times.
  // The dated Qunar page is a reference only. Its contents can change
  // with a timetable revision, even with a date parameter in the URL.
  const december = ["2026-12-25", "2026-12-27"];
  const autumnDays = ["2026-11-22", ...december];
  const services = [
    [december, "4e000D700107", "D7001", "武汉 06:06 → 阳新 07:03", "CRH2A重联", 16, "2026-12-29"],
    [december, "39000D522100", "D5221", "汉口 06:15 → 孝感东 06:40", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "4e000C56270C", "C5627", "武汉 06:24 → 蕲春南 07:32", "CRH2A", 8, "2026-12-24"],
    [autumnDays, "4e000C55210J", "C5521", "武汉 06:31 → 大冶北 07:06", "CRH2A", 8, "2026-12-29", "?date=2026-12-28"],
    [autumnDays, "4e000C56310D", "C5631", "武汉 06:47 → 黄冈东 07:18", "CRH2A", 8, "2026-10-21"],
    [autumnDays, "4e000D70030F", "D7003", "武汉 06:58 → 阳新 08:01", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "4e000D701904", "D7019", "武汉 07:06 → 武穴北 08:32", "CRH2A", 8, "2026-12-27", "?date=2026-12-26"],
    [autumnDays, "4e000D70110E", "D7011", "武汉 07:18 → 阳新 08:10", "CRH2A", 8, "2026-12-12", "?date=2026-12-12", "huoche"],
    [december, "39000D70020E", "D7002", "阳新 07:24 → 武汉 08:25", "CRH2A重联", 16, "2026-12-29"],
    [autumnDays, "4e000D700709", "D7007", "武汉 08:37 → 大冶北 09:19", "CR400BF重联", 16, "2026-12-29"],
    [autumnDays, "39000D70120J", "D7012", "阳新 08:40 → 武汉 09:41", "CRH2A", 8, "2026-11-01", "", "huoche"],
    [december, "39000C550650", "C5506", "武穴北 08:25 → 武汉 09:52", "CR400BF-S", 8, "2026-12-27", "?date=2026-12-25"],
    [autumnDays, "4e000D70130C", "D7013", "武汉 10:29 → 武穴北 11:49", "CRH2A", 8, "2026-12-29"],
    [december, "4r000D522808", "D5228", "云梦东 11:21 → 汉口 12:00", "CRH2A", 8, "2026-12-29"],
    [december, "39000D522904", "D5229", "汉口 12:20 → 云梦东 13:13", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "39000D70140J", "D7014", "武穴北 12:32 → 武汉 13:57", "CRH2A", 8, "2026-12-29"],
    [december, "4r000D523006", "D5230", "云梦东 13:44 → 汉口 14:34", "CRH2A", 8, "2026-12-29"],
    [december, "39000D52310C", "D5231", "汉口 14:58 → 云梦东 15:43", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "4e000D701709", "D7017", "武汉 16:59 → 武穴北 18:13", "CRH2A", 8, "2026-12-29"],
    [december, "39000D523301", "D5233", "汉口 17:42 → 云梦东 18:23", "CRH2A", 8, "2026-12-29"],
    [december, "39000D702404", "D7024", "武穴北 17:42 → 武汉 18:43", "CRH2A", 8, "2026-11-07", "", "huoche"],
    [december, "4r000D523404", "D5234", "云梦东 18:42 → 汉口 19:28", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "39000D70180G", "D7018", "武穴北 18:31 → 武汉 19:54", "CRH2A", 8, "2026-12-29"],
    [autumnDays, "39000C55180U", "C5518", "阳新 19:42 → 武汉 20:30", "CR400AF-A", 16, "2026-12-29"],
    [december, "39000D702003", "D7020", "武穴北 20:37 → 武汉 22:02", "CRH2A", 8, "2026-10-21"],
    [autumnDays, "39000D700807", "D7008", "大冶北 21:42 → 武汉 22:18", "CR400BF重联", 16, "2026-12-29"],
    [autumnDays, "39000C563209", "C5632", "武穴北 21:36 → 武汉 22:50", "CRH2A", 8, "2026-12-15"]
  ];
  for (const [days, id, code, route, model, cars, date, query = "", site = "train"] of services) {
    const stock = Object.freeze({
      model, cars, reference: true,
      source: "https://" + site + ".qunar.com/train/timetable/" + code + query,
      note: "去哪儿 " + date + " 页面 · " + code + " " + route + "。车型与编组仅供参考，实际配车待核。"
    });
    for (const day of days) trips[day][day + "_" + id] = stock;
  }
  return trips;
})();
