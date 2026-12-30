"use strict";
// node tests/replay-paths.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const routes = require("../web/replay-paths.js");
const read = file => fs.readFileSync(path.join(__dirname, "../web", file), "utf8");
const browser = vm.createContext({window:{}});
for (const file of ["corridors.js", "replay-paths.js"]) vm.runInContext(read(file), browser);

let scheduled = 0, neighbors = 0;
for (const file of ["data-2026-11-22.js", "data-2026-12-25.js", "data.js"]) {
  vm.runInContext(read(file), browser);
  const data = browser.window.RAIL;
  const stations = Object.keys(data.counts);
  const local = new Set(stations);
  for (const train of data.trains) {
    const adjacent = Boolean(train.adjacent);
    const input = {id:train.id, codes:train.codes, stops:train.stops};
    const result = routes.inspect(input, data.date, local, adjacent);
    assert.deepEqual(result.issues, [], train.id);
    if (!train.stops.some(s => local.has(s[0]))) {
      // Non-stop sleepers use a separate, independently checked mileage model.
      assert.ok(train.pass);
      assert.deepEqual(result.paths, []);
      continue;
    }
    const expected = JSON.stringify(train.paths);
    const web = browser.window.ReplayPaths.build(input, data.date, stations, adjacent);
    assert.equal(JSON.stringify(result.paths), expected, train.id);
    assert.equal(JSON.stringify(web), expected, train.id);
    if (adjacent) neighbors++;
    else scheduled++;
  }
}
assert.ok(scheduled && neighbors);

const stations = Object.keys(browser.window.RAIL.counts);
const date = "2026-12-27";
const journey = stops => ({codes:["D123"], stops});
const isolated = journey([["未收录甲",null,0,0],["汉口",3600,3800,1],["未收录乙",7200,null,0]]);
const partial = routes.inspect(isolated, date, stations);
assert.deepEqual(partial.paths, [[["汉口",3600,3800]]]);
assert.deepEqual(partial.issues, [
  {kind:"external", from:"未收录甲", to:"汉口"},
  {kind:"external", from:"汉口", to:"未收录乙"}
]);
const gap = journey([["天河街",null,120,1],["纸坊东",3600,3660,1],["山坡东",4200,null,1]]);
const split = routes.inspect(gap, date, stations);
assert.deepEqual(split.issues, [{kind:"local", from:"天河街", to:"纸坊东"}]);
assert.deepEqual(split.paths.map(run => run.map(p => p[0])), [
  ["天河街"], ["纸坊东","乌龙泉南","土地堂东","山坡东"]
]);

// Intermediate time 126.5 s rounds to 126 s in the offline compiler.
const ties = journey([["南湖东",null,600,1],["庙山",820,null,1]]);
assert.deepEqual(routes.build(ties, date, stations)[0][1], ["汤逊湖",726,726]);
const short = journey([["南湖东",null,600,1],["庙山",601,null,1]]);
assert.equal(routes.inspect(short, date, stations).issues[0].kind, "timing");
const reversed = journey([["汉口",null,70,1],["武昌",50,null,1]]);
assert.equal(routes.inspect(reversed, date, stations).issues[0].kind, "chronology");

const returns = journey([["汉口",null,300,1],["襄阳东",8000,8300,0],["汉口",15600,null,1]]);
const twoRuns = routes.build(returns, date, stations);
assert.equal(twoRuns.length, 2);
assert.ok(twoRuns[0].at(-1)[2] < 8000 && twoRuns[1][0][1] > 8300);
const late = journey([["鄂州",null,82740,0],["武昌",86640,88080,0],["襄阳",100440,null,0]]);
assert.deepEqual(routes.build(late, date, stations), []);
assert.deepEqual(routes.build(late, date, stations, true)[0].map(p => p[0]),
  ["鄂州向","何刘","武汉东","武昌"]);
const unrelated = journey([["鄂州",null,90000,0],["武昌",93800,null,0]]);
assert.deepEqual(routes.build(unrelated, date, stations, true), []);
for (const [code, east, start, arrive, depart, end] of [
  ["K872","安庆",1305,1427,1433,1745],
  ["K858","杭州东",1166,1433,1439,1732]
]) {
  const sleeper = {codes:[code], stops:[
    [east,null,start*60,0], ["武昌",arrive*60,depart*60,1], ["重庆北",end*60,null,0]
  ]};
  const result = routes.inspect(sleeper, "2027-01-05", stations);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.paths[0].map(p => p[0]),
    ["葛店南向","左岭","花山南","花山所","武汉东","南湖东","武昌","汉西","新墩","高桥所","汉川北向"]);
  assert.deepEqual(routes.build(sleeper, date, stations), [[["武昌",arrive*60,depart*60]]]);
  sleeper.stops[2][0] = "未知站";
  assert.equal(routes.inspect(sleeper, "2027-01-05", stations).issues.length, 2);
}
console.log(`Replay paths match offline bundles: ${scheduled} scheduled, ${neighbors} across midnight`);
