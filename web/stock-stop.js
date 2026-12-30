"use strict";
// The drawing's left platform end is 0 and its right end is 1.
// All platform lengths are in metres. A station name alone selects the
// station default, which never assigns an unknown call to a specific face.
(() => {
  const stations = new Map();

  function record(names, platformM, source, url, faces = "", basis = "站台资料") {
    const info = Object.freeze({platformM, basis, source, url});
    for (const name of names.split(" ")) {
      if (!stations.has(name)) stations.set(name, new Map());
      const table = stations.get(name);
      for (const face of faces.split(" ")) table.set(face, info);
    }
  }

  function outline(name, faces, metres, id, inferred = false) {
    const kind = id < 0 ? "relation" : "way";
    const url = "https://www.openstreetmap.org/" + kind + "/" + Math.abs(id);
    const source = "© OpenStreetMap 贡献者 · 站台轮廓" + (inferred ? "（台面按配线推定）" : "");
    record(name, metres, source, url, faces, "地图量测");
  }

  // Drawing scale only. Published construction dimensions and platform
  // outlines below take priority over this generic scale.
  const dimensions = "https://www.chinatod.com.cn/uploadfile/2024/0428/20240428030216540.pdf#page=34";
  record("", 450, "站台长度待核，按常见动车站台长度绘制", dimensions, "", "绘图参考");

  // 武孝、武咸城际部分小站没有独立台长记录，参照同线车站绘制。
  const airport = "https://news.cnhubei.com/xw/wuhan/201506/t3280488.shtml";
  record("后湖 金银潭 天河街", 230, "武孝城际 · 参照天河机场站", airport, "", "线路估算");
  record("汤逊湖 庙山 普安 纸坊东 乌龙泉南 土地堂东", 230, "武咸城际 · 参照山坡东站台轮廓",
    "https://www.openstreetmap.org/way/1157131620", "", "线路估算");
  // 地图地下轮廓远长于有效站台，采用工程报道中的尺寸。
  record("天河机场", 230, "荆楚网 · 汉孝城际铁路机场站封顶", airport);

  // © OpenStreetMap contributors, ODbL 1.0, 2026-12-28.
  // Overpass: way[railway=platform](30.07,114.19,30.85,114.63);out geom;
  // Longest chord of each outline in local WGS84 metres, rounded to 5 m.
  // A mapped outline can include ramps. It is not a usable track length.
  const survey = "https://m.zhichengyz.com/p-17941";
  record("武汉", 525, "武汉站房建设备管理维修资料 · 全站平均", survey, "", "场区估算");
  outline("武汉", "1", 460, 470078218);
  outline("武汉", "2 3", 465, 470078219);
  outline("武汉", "4 5", 470, 470078220);
  outline("武汉", "6 7", 475, 470078221);
  outline("武汉", "8 9", 475, 470078222);
  outline("武汉", "10 11", 475, 470078217);
  outline("武汉", "12 13", 470, 470078216);
  outline("武汉", "14 15", 470, 470078215);
  // 普客场采用维修测量资料的近似值。OSM 470078212–214 轮廓偏短。
  record("武汉", 560, "武汉站房建设备管理维修资料 · 普客场约 560 米",
    survey, "16 17 18 19 20", "场区估算");

  // 汉口编号从南向北，OSM 编号方向与之相反。
  outline("汉口", "1", 540, 771075389, true);
  outline("汉口", "2 3", 540, 771075388, true);
  outline("汉口", "4 5", 540, 771075387, true);
  outline("汉口", "6 7", 540, 771075386, true);
  outline("汉口", "8 9", 540, 771075385, true);
  outline("汉口", "10 11", 540, 771075384, true);
  outline("汉口", "12 13", 540, 771075383, true);
  outline("汉口", "14 15", 540, 771075382, true);
  outline("汉口", "16 17", 540, 771075381, true);
  outline("汉口", "18", 540, 771075380, true);
  outline("武昌", "1", 550, 230473778);
  outline("武昌", "2 3", 550, 230473779);
  outline("武昌", "4 5", 550, 230473780);
  outline("武昌", "6 7", 550, 230473781);
  outline("武昌", "8 9", 550, 230473782);
  record("武汉东", 480, "台面待核，参照城际场站台轮廓", "https://www.openstreetmap.org/way/1093810434", "", "场区估算");
  record("山坡东", 230, "台面待核，参照本站站台轮廓", "https://www.openstreetmap.org/way/1157131620", "", "场区估算");
  record("盘龙城", 230, "台面待核，参照本站站台轮廓", "https://www.openstreetmap.org/way/1043474279", "", "场区估算");
  outline("武汉东", "1", 480, 1093810434);
  outline("武汉东", "2 3", 480, 1093810435);
  outline("武汉东", "4 5", 480, 1093810436);
  outline("武汉东", "6 7", 585, 1093810437);
  outline("武汉东", "8", 580, 1271100368);
  outline("南湖东", "1 2", 230, 401610074);
  outline("山坡东", "1", 235, 1157131621);
  outline("山坡东", "2", 230, 1157131620);
  outline("花山南", "1", 230, 691807135, true);
  outline("花山南", "2", 230, 691807147, true);
  outline("左岭", "1", 230, 691807137, true);
  outline("左岭", "2", 230, 691807140, true);
  outline("盘龙城", "1", 235, 1043474280, true);
  outline("盘龙城", "2", 230, 1043474279, true);

  // Where all known edges agree, use that common length for a call
  // without an assigned face. For mixed yards keep an explicit estimate.
  for (const table of stations.values()) {
    if (table.has("")) continue;
    const edges = [...table.values()];
    const metres = edges[0].platformM;
    if (edges.every(edge => edge.platformM === metres)) {
      table.set("", Object.freeze({platformM: metres, basis: "场区估算",
        source: "台面待核，参照本站已知站台", url: edges[0].url}));
    }
  }

  function platform(name, face) {
    const table = stations.get(name);
    return table?.get(String(face ?? "")) ?? table?.get("") ?? stations.get("").get("");
  }

  // The platform runs from left to right in drawing coordinates. For a reversal
  // the arrival fixes the footprint until the other cab leads the departure.
  const placements = new WeakMap();
  const design = "https://m.fx361.com/news/2020/1217/15244225.html";
  const effectiveLength = "https://www.nra.gov.cn/xxgk/gkml/jgfl/fzs/202109/P020220727442149265844.pdf#page=5";
  const noses = {af:.39, bf:.33, al:.4, two:.34, ice:.26, blue:.32, one:.22, city:.21, five:.25, power:.18};
  // Shape proportions in the side illustration. The cab window is drawn
  // 26% of the way from the start of the sloping nose. No survey is implied.
  const noseRatio = shape => noses[shape] ?? .3;

  function place(name, face, direction, lengthM, trainId, stock) {
    if (direction !== 1 && direction !== -1) throw new RangeError("行车方向应为 1 或 -1");
    if (!Number.isFinite(lengthM) || lengthM <= 0) throw new RangeError("列车长度应为正数，单位为米");
    const refs = typeof window !== "undefined" && window.STOCK_REFS;
    const measured = trainId && refs?.stops?.[[trainId, name, face].join("|")];
    const count = stock?.cars?.length || 0;
    const entry = !stock?.conventional && refs?.boards?.[[name, face, direction, count].join("|")];
    const exact = measured && Math.abs(measured.lengthM - lengthM) < .05;
    const info = exact ? {platformM: measured.platformM, basis: "停车位置资料", url: measured.source}
      : entry ? {platformM: entry.platformM, basis: "停车标资料", url: entry.source} : platform(name, face);
    const {platformM} = info;
    const spare = platformM - lengthM;
    const emu = stock && !stock.conventional && stock.shape !== "power";
    const numbered = /^\d+$/.test(String(face));
    let front = spare / 2, boardM = null, cabM = null, source = null;
    let method = "center", label = "位置待核 · 居中示意";
    if (exact) {
      front = direction === 1 ? spare - measured.leftM : measured.leftM;
      method = "measured";
      label = "按逐车位置资料";
    } else if (spare < 0) {
      method = "overrun";
      label = "编组与台长待核";
    } else if (entry || (numbered && emu && [8,16,17].includes(count))) {
      const endCar = stock.cars[direction === 1 ? count - 1 : 0];
      const calibrated = entry?.cabM?.[stock.model];
      cabM = calibrated ?? endCar.len * noseRatio(stock.shape) * .74;
      if (entry) {
        front = entry.insetM - cabM;
        source = entry.source;
        method = "board";
        label = (entry.counts.length > 1 ? entry.counts.join("/") + " 辆共标" : count + " 辆标") +
          (calibrated == null ? " · 侧窗位置估算" : " · 按标位推算");
      } else if (count === 17 || platformM < 450 || spare / 2 < 15 - cabM) {
        // A 439.9 m set has only 10.1 m of spare platform on a 450 m face.
        // Share that margin without treating its derived cab position as a surveyed sign.
        method = "balanced";
        source = effectiveLength;
        label = count + " 辆 · 两端均留余量估算";
      } else {
        // Typical through-platform design. 15 m refers to the board, never the nose.
        front = 15 - cabM;
        method = "shared";
        source = design;
        label = "8/16 辆共标估算";
      }
      if (method === "board" || method === "shared") {
        const inset = entry?.insetM ?? 15;
        boardM = direction === 1 ? platformM - inset : inset;
      }
    }
    const leftM = exact ? measured.leftM : direction === 1 ? spare - front : front;
    const rightM = spare - leftM;
    const center = (leftM + lengthM / 2) / platformM;
    const headM = direction === 1 ? leftM + lengthM : leftM;
    const tailM = direction === 1 ? leftM : leftM + lengthM;
    const overhang = Math.max(0, -leftM) + Math.max(0, -rightM);
    const powerOnly = method === "overrun" && stock?.cars[0]?.drive && stock?.cars.at(-1)?.drive &&
      stock.cars[0].len >= -leftM && stock.cars.at(-1).len >= -rightM;
    if (powerOnly) label = "两端动力车伸出台面 · 估算";
    if (overhang > .001 && method === "board") label = "停车标与编组冲突 · 待核";
    return {...info, direction, lengthM, center, headM, tailM, leftM, rightM,
      head: headM / platformM, tail: tailM / platformM, span: lengthM / platformM,
      method, boardM, cabM, powerOnly: !!powerOnly, sourceUrl: source, estimated: !exact, overhang, label};
  }

  // A missing roster gets a drawing interval only. It never acquires a model,
  // a car count, a coupling flag or a verified stop board from another train.
  const ranges = new WeakMap();
  function family(tr, stock) {
    const code = tr.codes?.[0] || "";
    if (code.startsWith("Y")) return "tour";
    if (stock.conventional || /^[VNZ]/.test(code) ||
        (tr.day < "2026-11-25" && /^[KT]/.test(code))) return "coach";
    if (stock.shape === "power" || (code[0] === "D" &&
        (tr.day >= "2026-12-28" || Number(code.slice(1)) < 300))) return "power";
    return "emu";
  }

  function prepare(rail, get) {
    const samples = new Map(), pending = [];
    const add = (key, metres) => {
      if (!samples.has(key)) samples.set(key, []);
      samples.get(key).push(metres);
    };
    for (const tr of rail.trains) {
      const m = get(tr);
      const kind = family(tr, m);
      const route = [tr.stops[0][0], tr.stops.at(-1)[0]].sort().join("|");
      const keys = [kind + "|" + route, kind + "|" + m.model.split(" ")[0],
        kind + "|" + tr.codes[0][0], kind];
      if (!m.length) {
        pending.push({tr, m, kind, keys});
      } else if (!m.uncertain) {
        for (const key of keys) add(key, m.length);
      }
    }
    // Use a real sample near the median. Averaging a short set and a long
    // set would produce an intermediate length that neither train has.
    const typical = new Map();
    for (const [key, values] of samples) {
      values.sort((a,b) => a-b);
      typical.set(key, values[(values.length-1)>>1]);
    }
    for (const {tr, m, kind, keys} of pending) {
      const code = tr.codes[0];
      let span, reason;
      if (kind === "tour" && m.model === "25B" && /^Y7[12]\d$/.test(code) &&
          window.STOCK_DATA.region === "wuhan") {
        span = 240;
        reason = "参考武汉环线 Y713 的客车长度";
      } else if (tr.id === "2026-12-31_65000Y119200" && code === "Y1192" &&
          tr.stops[0][0] === "广州白云" && tr.stops.at(-1)[0] === "龙岩") {
        span = 480;
        reason = "参考同日同区间的白云号行程，车次对应待核";
      } else if (kind === "power" && /长编组/.test(m.model)) {
        span = 460;
        reason = "参考同类长编组动集";
      } else {
        const thresholds = [2,3,3,3];
        const chosen = keys.findIndex((key,i) => (samples.get(key)?.length || 0) >= thresholds[i]);
        if (chosen >= 0) {
          span = typical.get(keys[chosen]);
          reason = ["同区间同类列车","同车型","同类同字头列车","同类列车"][chosen] +
            "的参考长度（" + samples.get(keys[chosen]).length + " 趟）";
        } else {
          span = {emu:210,power:230,coach:430,tour:260}[kind];
          reason = "同类列车常见长度示意";
        }
      }
      ranges.set(tr, {span:Math.round(span / 10) * 10, reason, kind});
    }
  }

  function approximate(c, stock, direction) {
    const info = platform(c.name, c.face);
    const {platformM} = info;
    const sample = ranges.get(c.tr);
    const kind = family(c.tr, stock);
    const useSample = sample?.kind === kind;
    const requested = useSample ? sample.span : {emu:210,power:230,coach:430,tour:260}[kind];
    const reason = useSample ? sample.reason : "同类列车常见长度示意";
    // The shaded area is a portion of the platform, not a physical train length.
    const lengthM = Math.min(requested, platformM);
    const spare = platformM - lengthM;
    const towardEnd = kind === "emu" && platformM >= 450 && lengthM < platformM * .9;
    const front = towardEnd ? Math.min(spare / 2, platformM * .025) : spare / 2;
    const leftM = direction === 1 ? spare-front : front;
    const headM = direction === 1 ? leftM+lengthM : leftM;
    const tailM = direction === 1 ? leftM : leftM+lengthM;
    const center = (leftM + lengthM / 2) / platformM;
    return {...info, direction, center, headM, tailM, lengthM, leftM, rightM:spare-leftM,
      head:headM/platformM, tail:tailM/platformM, span:lengthM/platformM, overhang:0,
      method:"range", label:"大致停车范围", reason, boardM:null, cabM:null,
      estimated:true, rough:true, towardEnd};
  }

  function zone(p) {
    if (p.span >= .8) return "覆盖站台大部";
    if (p.center < .4) return "站台左侧";
    if (p.center > .6) return "站台右侧";
    if (p.center < .46) return "中部偏左";
    if (p.center > .54) return "中部偏右";
    return "站台中部";
  }

  function forCall(c, stock) {
    if (!c?.tr || !stock) return null;
    const previous = placements.get(c);
    if (previous?.stock === stock && previous.face === c.face) return previous.position;
    const {arrive, depart} = window.yardDirections(c);
    const direction = c.a == null ? depart : arrive;
    const position = stock.length
      ? place(c.name, c.face, direction, stock.length, c.tr.id, stock)
      : approximate(c, stock, direction);
    position.zone = zone(position);
    position.facePending = !/^\d+$/.test(String(c.face));
    placements.set(c, {stock, face:c.face, position});
    return position;
  }

  const api = Object.freeze({platform, place, forCall, noseRatio, prepare});
  if (typeof window !== "undefined") window.StockStop = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
