"use strict";

// Times are seconds relative to midnight in the selected timetable.
(function (net) {
  const day = 86400;

  // Match Python round() at exact half seconds, including the day boundary.
  function round(value) {
    const whole = Math.floor(value);
    return value - whole === .5 && whole % 2 === 0 ? whole : Math.round(value);
  }

  function corridor(codes, from, to, external) {
    const table = external ? net.outside : net.local;
    const key = from + " " + to;
    for (const code of codes) {
      const index = table[code + " " + key];
      if (index !== undefined) return net.chains[index];
    }
    return net.chains[table[key]];
  }

  // The distance table extends beyond the map. Keep only the nodes between
  // the scheduled local call and the point where the line leaves the map.
  function byDistance(chain, profile, other, start, end, incoming) {
    const {km, endpoint_seconds: allowance} = profile;
    const origin = km[chain[0]], distance = km[other] - origin;
    const cruise = end - start - 2 * allowance;
    if (!distance || cruise <= 0) return null;
    const points = [];
    for (let i = 1; i < chain.length; i++) {
      const fraction = (km[chain[i]] - origin) / distance;
      if (!(fraction > 0 && fraction < 1)) return null;
      const offset = round(allowance + cruise * fraction);
      const time = incoming ? end - offset : start + offset;
      points.push([chain[i], time, time]);
    }
    if (incoming) points.reverse();
    return points;
  }

  function interpolate(names, start, end, prefix, incoming, outgoing) {
    const overrides = incoming || outgoing ? net.externalWeights : net.localWeights;
    const weights = [];
    let total = 0;
    for (let i = 1; i < names.length; i++) {
      const edge = names[i-1] + " " + names[i];
      let weight = overrides[prefix + " " + edge] ?? net.weights[edge];
      if (i === 1 && !incoming) weight += net.allowance;
      if (i === names.length - 1 && !outgoing) weight += net.allowance;
      total += weight;
      weights.push(weight);
    }
    // Keep at least 5% of the interval outside the map at an external call.
    if (incoming || outgoing) {
      const span = Math.min(total, Math.floor((end - start) * .95));
      if (incoming) start = end - span;
      else end = start + span;
    }
    if (end - start < weights.length) return null;
    // Scheduled stops are added by the caller. Include unscheduled points only.
    const points = incoming ? [[names[0], start, start]] : [];
    let elapsed = 0;
    for (let i = 1; i < names.length - 1; i++) {
      elapsed += weights[i-1];
      const time = start + round((end - start) * elapsed / total);
      points.push([names[i], time, time]);
    }
    if (outgoing) points.push([names.at(-1), end, end]);
    return points;
  }

  function inspect(train, date, stations, adjacent = false) {
    const paths = [], issues = [];
    const local = stations instanceof Set ? stations : new Set(stations);
    const {stops, codes} = train;
    let prefix = codes[0][0];
    if (date < "2026-11-25") prefix = ({K:"V", T:"N"})[prefix] || prefix;
    const calls = stops.map(([name, a, b]) => [name, a ?? b, b ?? a]);
    for (let i = 0; i < calls.length; i++) {
      const [name, a, b] = calls[i];
      const prev = calls[i-1];
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a > b || (prev && prev[2] >= a)) {
        issues.push({kind:"chronology", from:prev?.[0] ?? name, to:name});
        return {paths, issues};
      }
    }

    // Match the full three-stop pattern as well as the service number. Earlier
    // conventional trains used some of the same numbers on unrelated routes.
    const sleeper = date >= net.sleepers.since && prefix === "K" &&
      net.sleepers.services.find(([numbers, names]) => numbers.some(code => codes.includes(code)) &&
        calls.some((_, i) => names.every((name, j) => calls[i+j]?.[0] === name)));

    function between(a, b) {
      const from = a[0], to = b[0], start = a[2], end = b[1];
      const incoming = !local.has(from), outgoing = !local.has(to);
      const external = incoming || outgoing;
      let chain = incoming ? corridor(codes, to, from, true) : corridor(codes, from, to, external);
      if (!chain && sleeper) {
        const [east, anchor, west] = sleeper[1];
        if (from === east && to === anchor) chain = net.sleepers.incoming;
        if (from === anchor && to === west) chain = net.sleepers.outgoing;
      }
      if (!chain) {
        issues.push({kind:external ? "external" : "local", from, to});
        return null;
      }
      const profile = external && net.profiles[chain[0] + " " + chain.at(-1)];
      const other = incoming ? from : to;
      const points = profile && profile.km[other] !== undefined
        ? byDistance(chain, profile, other, start, end, incoming)
        : interpolate(incoming ? chain.slice().reverse() : chain, start, end, prefix, incoming, outgoing);
      if (!points || points.some((p, i) => p[1] <= (i ? points[i-1][2] : start) || p[1] >= end)) {
        issues.push({kind:"timing", from, to});
        return null;
      }
      return points;
    }

    function append(path) {
      if (adjacent) {
        // Keep the nearest call on either side of the clock window as an anchor.
        let lo = 0, hi = path.length - 1;
        for (let i = 0; i < path.length; i++) {
          const [, a, b] = path[i];
          if (a === b) continue;
          if (b < 0) lo = i;
          if (a >= day) { hi = i; break; }
        }
        if (path[lo][1] >= day || path[hi][2] <= 0) return;
        path = path.slice(lo, hi + 1);
      }
      paths.push(path);
    }

    for (let i = 0; i < calls.length;) {
      if (!local.has(calls[i][0])) { i++; continue; }
      const first = i;
      let inScope = false;
      while (i < calls.length && local.has(calls[i][0])) {
        const [, a, b] = calls[i++];
        if (a < day && b >= 0) inScope = true;
      }
      if (!adjacent && !inScope) continue;
      let path = first ? between(calls[first-1], calls[first]) || [] : [];
      path.push(calls[first]);
      for (let j = first + 1; j < i; j++) {
        const points = between(calls[j-1], calls[j]);
        if (points) path.push(...points);
        else {
          // A missing link splits the run. Both timed stops remain on the board.
          append(path);
          path = [];
        }
        path.push(calls[j]);
      }
      if (i < calls.length) path.push(...(between(calls[i-1], calls[i]) || []));
      append(path);
    }
    return {paths, issues};
  }

  function build(train, date, stations, adjacent = false) {
    return inspect(train, date, stations, adjacent).paths;
  }

  const api = {build, inspect};
  if (typeof module !== "undefined") module.exports = api;
  else window.ReplayPaths = api;
})(typeof module !== "undefined" ? require("./corridors.js") : window.REPLAY_CORRIDORS);
