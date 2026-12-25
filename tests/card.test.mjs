// Run with: node --test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The card exports nothing, because a resource added as plain JavaScript could
// not load it then. So the tests add the exports, and stand in for the browser.
globalThis.HTMLElement = class {
  attachShadow() {
    this.shadowRoot = {};
  }
};
globalThis.customElements = { get() {}, define: (_name, element) => (globalThis.Card = element) };
globalThis.window = globalThis;
console.info = () => {};

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const names = "DEFAULTS, TYPE_ICON, TYPE_LABEL, NODE_FIELDS, LINK_FIELDS, unitToMbps, toMbps, fmtRate, fmtLatency, fmtState, placeRow";
const source = `${read("../dist/network-flow-card.js")}\nexport { ${names} };`;
const card = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

function layout(config) {
  const element = new globalThis.Card();
  element._render = () => element._layout();
  element.setConfig(config);
  return element;
}

test("units", () => {
  const expected = {
    "bit/s": 1e-6, bps: 1e-6, "kbit/s": 1e-3, kbps: 1e-3, "Mbit/s": 1, Mbps: 1, "mbit/s": 1, "Mb/s": 1,
    "Gbit/s": 1e3, "Tbit/s": 1e6, "B/s": 8e-6, Bps: 8e-6, "kB/s": 8e-3, "KB/s": 8e-3, "MB/s": 8, MBps: 8,
    "GB/s": 8e3, "KiB/s": 8.192e-3, "MiB/s": 8.388608, "GiB/s": 8589.934592, "Mbits/s": 1, "bytes/s": 8e-6, clients: 1,
  };
  for (const [unit, factor] of Object.entries(expected)) {
    assert.ok(Math.abs(card.unitToMbps(unit) / factor - 1) < 1e-9, `${unit}: ${card.unitToMbps(unit)}`);
  }
  assert.equal(card.toMbps({ value: 5, unit: null }), 5);
  assert.equal(card.toMbps({ value: -5, unit: "MB/s" }), 0);
  assert.equal(card.toMbps({ value: null, unit: "MB/s" }), null);
});

test("rates and latency stay short enough for a circle", () => {
  const rates = { 0: "0 Mbps", 0.0004: "0.4 kbps", 0.05: "50 kbps", 0.9999: "1 Mbps", 1.25: "1.3 Mbps", 9.96: "10 Mbps", 15.2: "15 Mbps", 999.7: "1 Gbps", 1234: "1.2 Gbps", 10000: "10 Gbps" };
  for (const [mbps, text] of Object.entries(rates)) assert.equal(card.fmtRate(Number(mbps)), text);
  assert.equal(card.fmtRate(null), "—");
  assert.equal(card.fmtRate(1.25, { language: "en", number_format: "decimal_comma" }), "1,3 Mbps");
  assert.equal(card.fmtLatency({ value: 8.44, unit: "ms" }), "8.4 ms");
  assert.equal(card.fmtLatency({ value: 0.0412, unit: "s" }), "41 ms");
  assert.equal(card.fmtLatency({ value: null }), "—");
});

test("other values are formatted by Home Assistant", () => {
  const hass = {
    entities: { "sensor.exact": { display_precision: 2 } },
    states: {
      "sensor.cpu": { state: "12.3456789", attributes: { unit_of_measurement: "%", load: 0.123456 } },
      "sensor.exact": { state: "12.3456789", attributes: {} },
      "sensor.clients": { state: "unavailable", attributes: {} },
      "sensor.mode": { state: "bridge", attributes: {} },
    },
    formatEntityState: (st, state) => `${state ?? st.state}|${st.attributes.unit_of_measurement ?? ""}`,
  };
  const show = (entity, unit, attribute) => card.fmtState(hass, { entity, attribute }, unit);
  assert.equal(show("sensor.cpu"), "12.3|%");
  assert.equal(show("sensor.cpu", "percent"), "12.3|percent");
  assert.equal(show("sensor.cpu", "", "load"), "0.1");
  assert.equal(show("sensor.cpu", "x", "load"), "0.1 x");
  assert.equal(show("sensor.exact"), "12.3456789|"); // Home Assistant applies the precision.
  assert.equal(show("sensor.mode"), "bridge|");
  assert.equal(show("sensor.clients", "clients"), "—");
  assert.equal(show("sensor.missing"), "—");
});

test("a row is centred on what its nodes want", () => {
  assert.deepEqual(card.placeRow([100], 10, 0, 200), [100]);
  assert.deepEqual(card.placeRow([100, 100, 100], 10, 0, 200), [90, 100, 110]);
  assert.deepEqual(card.placeRow([100, 50, 100], 10, 0, 200), [95, 50, 105]);
  assert.deepEqual(card.placeRow([0, 0], 10, 5, 200), [5, 15]);
  assert.deepEqual(card.placeRow([199, 200], 10, 0, 200), [190, 200]);
});

test("no node overlaps another or leaves the card, whatever the network", () => {
  let seed = 7;
  const random = (max) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % max;
  };
  for (let round = 0; round < 3000; round++) {
    const nodes = [];
    const links = [];
    for (let level = 0; level < 2 + random(5); level++) {
      const above = nodes.filter((node) => node.level < level);
      for (let i = 0; i <= random(5); i++) {
        const node = { id: nodes.length, level };
        nodes.push(node);
        for (let n = 0; above.length && n <= random(2); n++) links.push({ from: above[random(above.length)].id, to: node.id });
      }
    }
    const { _config, _size } = layout({ nodes, links });
    for (const level of new Set(nodes.map((node) => node.level))) {
      const xs = _config.nodes.filter((node) => node.level === level).map((node) => node.x).sort((a, b) => a - b);
      assert.ok(xs[0] >= 64 && xs.at(-1) <= _size.W - 64, `outside: ${xs} of ${_size.W}`);
      xs.forEach((x, i) => assert.ok(!i || x - xs[i - 1] > 127.9, `overlap: ${xs}`));
    }
  }
});

test("links work whichever way round they are written", () => {
  const nodes = [{ id: "router", level: 0 }, { id: "ap", level: 1 }];
  for (const link of [{ from: "router", to: "ap" }, { from: "ap", to: "router" }]) {
    const { _config } = layout({ nodes, links: [link] });
    assert.deepEqual([_config.links[0].from.id, _config.links[0].to.id], ["router", "ap"]);
  }
});

test("mistakes in the configuration are explained", () => {
  const nodes = [{ id: 1 }, { id: "b" }];
  assert.throws(() => layout({ nodes: [] }), /non-empty list/);
  assert.throws(() => layout({ nodes: [{ name: "x" }] }), /node #1 has no 'id'/);
  assert.throws(() => layout({ nodes: [...nodes, { id: "1" }] }), /two nodes have the id '1'/);
  assert.throws(() => layout({ nodes, links: [{ from: "1", to: "c" }] }), /'to: c' is not a known node id/);
  assert.throws(() => layout({ nodes, links: [{ from: 1, to: "1" }] }), /connects '1' to itself/);
});

test("empty options mean the default", () => {
  const { _config } = layout({ nodes: [{ id: "a", level: "", max_speed: null }], row_gap: "", dots: null, width: "600" });
  assert.equal(_config.row_gap, card.DEFAULTS.row_gap);
  assert.equal(_config.dots, card.DEFAULTS.dots);
  assert.equal(_config.width, 600);
  assert.equal(_config.nodes[0].level, 0);
  assert.equal(_config.nodes[0].max_speed, card.DEFAULTS.max_speed);
});

test("the editor and the README cover every option", () => {
  const form = globalThis.Card.getConfigForm();
  const flat = (schema) => schema.flatMap((item) => (item.schema ? flat(item.schema) : [item.name]));
  const readme = read("../README.md");
  const table = (heading) => {
    const section = readme.split(`\n### ${heading}\n`)[1].split(/\n##/)[0];
    return [...section.matchAll(/^\| (`[^|]+) \|/gm)].flatMap(([, cell]) => [...cell.matchAll(/`(\w+)`/g)].map(([, name]) => name)).sort();
  };
  assert.deepEqual(flat(form.schema).sort(), table("Card"));
  assert.deepEqual(Object.keys(card.NODE_FIELDS).sort(), table("Nodes"));
  assert.deepEqual(Object.keys(card.LINK_FIELDS).sort(), table("Links"));
  assert.deepEqual(Object.keys(card.TYPE_LABEL), Object.keys(card.TYPE_ICON));
  for (const name of flat(form.schema)) assert.ok(form.computeLabel({ name }), name);
  form.assertConfig({ nodes: [{ id: "a", download: "sensor.a" }] });
  assert.throws(() => form.assertConfig({ nodes: [{ id: "a", download: { entity: "sensor.a" } }] }), /YAML/);
});
