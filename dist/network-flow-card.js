/**
 * Network Flow Card
 * A Home Assistant Lovelace card that draws your network topology as a flow
 * diagram, in the spirit of power-flow-card-plus: nodes on levels, throughput
 * shown as dots travelling along the links.
 *
 * No build step, no dependencies. Drop this file in /config/www/ and add it as
 * a Lovelace resource of type "JavaScript Module".
 */

const CARD_VERSION = "2026.09.06.2054";

const DEFAULTS = {
  width: 520,
  node_radius: 34,
  row_gap: 56,
  column_gap: 8,
  dots: 3,
  max_speed: 1000, // Mbit/s that counts as "full speed" for animation scaling
  min_speed: 0.02, // Mbit/s below which a link is considered idle
  max_duration: 6.0, // seconds for a dot to cross an idle-ish link
  min_duration: 0.8, // seconds for a dot to cross a saturated link
  lane_offset: 7,
};

// Width of a node's box: the circle is narrower than this, but the caption
// under it isn't, so this is what has to clear its neighbour. Layout and CSS
// both work from it, so they can't drift apart.
const NODE_WIDTH = 128;

const COLORS = {
  www: "#03a9f4",
  wired_modem: "#0288d1",
  wireless_modem: "#0288d1",
  router: "#7e57c2",
  switch: "#26a69a",
  ap: "#ef6c00",
  server: "#43a047",
  pc: "#8d6e63",
  default: "#78909c",
};

const TYPE_ICON = {
  www: "mdi:web",
  wired_modem: "mdi:router",
  wireless_modem: "mdi:router-wireless",
  router: "mdi:router-network",
  switch: "mdi:lan",
  ap: "mdi:access-point",
  server: "mdi:server",
  pc: "mdi:desktop-tower-monitor",
};

// "Wired Modem", "wired-modem" and "wired_modem" all mean the same thing, and
// the old single "modem" type still resolves to the wired one.
const TYPE_ALIAS = { modem: "wired_modem" };

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function normType(raw) {
  if (raw == null || raw === "") return "default";
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  const type = has(TYPE_ALIAS, key) ? TYPE_ALIAS[key] : key;
  // Unknown types fall back to the neutral defaults, and never to something
  // inherited from Object.prototype ("constructor" is a plausible node type).
  return has(TYPE_ICON, type) ? type : "default";
}

// "Mbit/s", "Mbps", "MB/s", "MiB/s" and so on. A small b is bits, a big one bytes.
const RATE_UNIT = /^([kmgt]?)(i?)(b|bit|byte)s?(?:\/s|ps)$/i;

// Everything is normalised to Mbit/s internally.
function unitToMbps(unit) {
  const match = RATE_UNIT.exec(String(unit).trim());
  if (!match) return 1;
  const [, prefix, binary, base] = match;
  const power = prefix ? "kmgt".indexOf(prefix.toLowerCase()) + 1 : 0;
  const bits = base === "B" || base.toLowerCase() === "byte" ? 8 : 1;
  return ((binary ? 1024 : 1000) ** power * bits) / 1e6;
}

const OFFLINE_STATES = new Set([
  "off", "unavailable", "unknown", "disconnected", "offline", "down", "not_home",
]);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// An option that is empty, as the editor can leave it, means the default.
const num = (v, fallback) => (v == null || v === "" || !isFinite(v) ? fallback : Number(v));

function mkSensor(def) {
  if (!def) return null;
  if (typeof def === "string") return { entity: def };
  if (typeof def === "object" && def.entity) return { ...def };
  return null;
}

function readSensor(hass, sensor) {
  if (!sensor || !hass) return { value: null, unit: null };
  const st = hass.states[sensor.entity];
  if (!st) return { value: null, unit: null };
  const raw = sensor.attribute ? st.attributes[sensor.attribute] : st.state;
  const v = parseFloat(raw);
  if (!isFinite(v)) return { value: null, unit: null };
  const mult = sensor.multiplier == null ? 1 : Number(sensor.multiplier);
  const unit = sensor.unit || st.attributes.unit_of_measurement || null;
  return { value: v * mult, unit };
}

// A rate can't be negative, but a derivative helper briefly says so when the
// counter behind it starts again.
function toMbps(reading) {
  if (reading.value == null) return null;
  return Math.max(0, reading.value * (reading.unit ? unitToMbps(reading.unit) : 1));
}

// The number format from the user's Home Assistant profile.
const NUMBER_LOCALE = { comma_decimal: "en-US", decimal_comma: "de", space_comma: "fr", quote_decimal: "de-CH", none: "en" };

// One decimal below 10 and none above, because it has to fit in a circle.
function fmtNumber(value, locale) {
  const language = (locale && (NUMBER_LOCALE[locale.number_format] || locale.language)) || "en";
  return value.toLocaleString(language, { maximumFractionDigits: value < 9.95 ? 1 : 0, useGrouping: false });
}

function fmtRate(mbps, locale) {
  if (mbps == null) return "—";
  if (mbps < 0.00005) return "0 Mbps";
  if (mbps < 0.9995) return `${fmtNumber(mbps * 1000, locale)} kbps`;
  if (mbps < 999.5) return `${fmtNumber(mbps, locale)} Mbps`;
  return `${fmtNumber(mbps / 1000, locale)} Gbps`;
}

const TO_MS = { s: 1000, "µs": 0.001, "μs": 0.001, us: 0.001 };

function fmtLatency(reading, locale) {
  if (reading.value == null) return "—";
  return `${fmtNumber(reading.value * (TO_MS[reading.unit] || 1), locale)} ms`;
}

// Any entity, formatted like in the rest of Home Assistant.
function fmtState(hass, sensor, unit) {
  const st = hass.states[sensor.entity];
  const raw = st && (sensor.attribute ? st.attributes[sensor.attribute] : st.state);
  if (raw == null || raw === "unavailable" || raw === "unknown") return "—";
  const number = String(raw).trim() === "" ? NaN : Number(raw);
  const rounded = String(Math.round(number * 10) / 10);
  if (sensor.attribute) {
    return `${isFinite(number) ? rounded : raw}${unit ? ` ${unit}` : ""}`;
  }
  // Without a display precision a sensor can have any number of decimals.
  const entry = hass.entities && hass.entities[sensor.entity];
  const round = isFinite(number) && !(entry && entry.display_precision != null);
  const shown = unit ? { ...st, attributes: { ...st.attributes, unit_of_measurement: unit } } : st;
  return hass.formatEntityState(shown, round ? rounded : undefined);
}

// Put the nodes of a row as close as possible to where they want to be, at
// least `gap` apart and between `lo` and `hi`. Nodes that want the same spot,
// such as siblings under one parent, end up evenly spread around it.
function placeRow(wants, gap, lo, hi) {
  const order = wants.map((_, i) => i).sort((a, b) => wants[a] - wants[b] || a - b);
  // With the gaps taken out, nodes only have to stay in order: whenever one
  // would end up left of the group before it, both move to their average.
  const groups = [];
  order.forEach((node, rank) => {
    let group = { sum: wants[node] - rank * gap, size: 1 };
    while (groups.length) {
      const before = groups[groups.length - 1];
      if (before.sum / before.size < group.sum / group.size) break;
      groups.pop();
      group = { sum: before.sum + group.sum, size: before.size + group.size };
    }
    groups.push(group);
  });
  const xs = new Array(wants.length);
  let rank = 0;
  groups.forEach(({ sum, size }) => {
    const x = clamp(sum / size, lo, hi - (wants.length - 1) * gap);
    for (const last = rank + size; rank < last; rank++) xs[order[rank]] = x + rank * gap;
  });
  return xs;
}

function cubic(x1, y1, c1x, c1y, c2x, c2y, x2, y2) {
  return `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

// Names, labels, icons and colours come from user YAML and are interpolated
// into markup, so a device called "Office <2>" or "A & B" must not break it.
function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

// ------------------------------------------------------------------ editor

const TYPE_LABEL = {
  www: "Internet",
  wired_modem: "Wired modem",
  wireless_modem: "Wireless modem",
  router: "Router",
  switch: "Switch",
  ap: "Access point",
  server: "Server",
  pc: "PC",
};

const TEXT = { text: {} };
const ENTITY = { entity: {} };
const SENSOR = { entity: { filter: { domain: "sensor" } } };
const number = (unit, options) => ({ number: { min: 0, mode: "box", unit_of_measurement: unit, ...options } });
const SPEED = number("Mbit/s", { step: "any" });
const PIXELS = number("px");
const SECONDS = number("s", { min: 0.1, step: 0.1 });

const NODE_FIELDS = {
  id: { label: "ID, to use in links", required: true, selector: TEXT },
  name: { label: "Name", selector: TEXT },
  type: {
    label: "Type",
    selector: {
      select: {
        mode: "dropdown",
        options: Object.keys(TYPE_LABEL).map((value) => ({ value, label: TYPE_LABEL[value] })),
      },
    },
  },
  level: { label: "Row, counting from 0 at the top", selector: number() },
  download: { label: "Download rate", selector: SENSOR },
  upload: { label: "Upload rate", selector: SENSOR },
  latency: { label: "Latency", selector: SENSOR },
  secondary: { label: "Extra value", selector: ENTITY },
  secondary_unit: { label: "Unit of the extra value", selector: TEXT },
  state: { label: "Entity that shows if it is online", selector: ENTITY },
  entity: { label: "Entity to open when tapped", selector: ENTITY },
  icon: { label: "Icon", selector: { icon: {} } },
  color: { label: "Colour, for example #ef6c00", selector: TEXT },
  max_speed: { label: "Full speed", selector: SPEED },
};

const LINK_FIELDS = {
  from: { label: "From (ID)", required: true, selector: TEXT },
  to: { label: "To (ID)", required: true, selector: TEXT },
  label: { label: "Caption", selector: TEXT },
  wireless: { label: "Wireless", selector: { boolean: {} } },
  download: { label: "Download rate", selector: SENSOR },
  upload: { label: "Upload rate", selector: SENSOR },
  max_speed: { label: "Full speed", selector: SPEED },
};

const CARD_LABEL = {
  title: "Title",
  nodes: "Devices",
  links: "Links between devices",
  max_speed: "Full speed",
  min_speed: "Idle below",
  dots: "Dots per lane",
  max_duration: "Slowest dot",
  min_duration: "Fastest dot",
  width: "Design width",
  node_radius: "Circle radius",
  row_gap: "Space between rows",
  column_gap: "Space between columns",
};

const CARD_FORM = [
  { name: "title", selector: TEXT },
  {
    name: "nodes",
    required: true,
    selector: { object: { multiple: true, label_field: "id", description_field: "name", fields: NODE_FIELDS } },
  },
  { name: "links", selector: { object: { multiple: true, fields: LINK_FIELDS } } },
  {
    name: "",
    type: "expandable",
    title: "Speed and layout",
    icon: "mdi:tune",
    flatten: true,
    schema: [
      {
        name: "",
        type: "grid",
        schema: [
          { name: "max_speed", selector: SPEED },
          { name: "min_speed", selector: SPEED },
          { name: "max_duration", selector: SECONDS },
          { name: "min_duration", selector: SECONDS },
          { name: "dots", selector: number(undefined, { max: 10 }) },
          { name: "width", selector: PIXELS },
          { name: "node_radius", selector: PIXELS },
          { name: "row_gap", selector: PIXELS },
          { name: "column_gap", selector: number("px", { min: -100 }) },
        ],
      },
    ],
  },
];

class NetworkFlowCard extends HTMLElement {
  static getConfigForm() {
    return {
      schema: CARD_FORM,
      computeLabel: ({ name }) => CARD_LABEL[name],
      computeHelper: ({ name }) => (has(DEFAULTS, name) ? `Default: ${DEFAULTS[name]}` : undefined),
      assertConfig: (config) => {
        const rates = [...(config.nodes || []), ...(config.links || [])].flatMap((item) =>
          ["download", "upload", "latency", "secondary"].map((key) => item && item[key])
        );
        if (rates.some((rate) => rate && typeof rate === "object")) {
          throw new Error("Sensors with a unit, multiplier or attribute of their own can only be edited in YAML.");
        }
      },
    };
  }

  static getStubConfig() {
    return {
      type: "custom:network-flow-card",
      title: "Network",
      nodes: [
        { id: "www", name: "Internet", type: "www", level: 0 },
        { id: "modem", name: "Modem", type: "wired_modem", level: 1 },
        { id: "router", name: "Router", type: "router", level: 2 },
      ],
      links: [
        { from: "www", to: "modem" },
        { from: "modem", to: "router" },
      ],
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._nodeEls = new Map();
    this._linkEls = new Map();
    this._lastRatio = new Map();
    this._built = false;
  }

  // ---------------------------------------------------------------- config

  setConfig(config) {
    if (!config || !Array.isArray(config.nodes) || !config.nodes.length) {
      throw new Error("network-flow-card: 'nodes' must be a non-empty list");
    }

    const opts = { ...config };
    Object.keys(DEFAULTS).forEach((key) => {
      opts[key] = num(config[key], DEFAULTS[key]);
    });

    const nodes = config.nodes.map((n, i) => {
      if (!n || n.id == null || n.id === "") throw new Error(`network-flow-card: node #${i + 1} has no 'id'`);
      const type = normType(n.type);
      return {
        id: String(n.id),
        name: n.name || String(n.id),
        type,
        level: num(n.level, 0),
        icon: n.icon || TYPE_ICON[type] || "mdi:lan-connect",
        color: n.color || COLORS[type] || COLORS.default,
        download: mkSensor(n.download),
        upload: mkSensor(n.upload),
        latency: mkSensor(n.latency),
        secondary: mkSensor(n.secondary),
        secondary_unit: n.secondary_unit || "",
        state_entity: n.state || null,
        entity: n.entity || null,
        max_speed: num(n.max_speed, opts.max_speed),
      };
    });

    const byId = new Map();
    nodes.forEach((n) => {
      if (byId.has(n.id)) throw new Error(`network-flow-card: two nodes have the id '${n.id}'`);
      byId.set(n.id, n);
    });

    const links = (config.links || []).map((l, i) => {
      let from = byId.get(String(l.from));
      let to = byId.get(String(l.to));
      if (!from) throw new Error(`network-flow-card: link #${i + 1} 'from: ${l.from}' is not a known node id`);
      if (!to) throw new Error(`network-flow-card: link #${i + 1} 'to: ${l.to}' is not a known node id`);
      if (from === to) throw new Error(`network-flow-card: link #${i + 1} connects '${l.from}' to itself`);
      // Links are drawn from the top down, whichever way round they are written.
      if (from.level > to.level) [from, to] = [to, from];

      let download = mkSensor(l.download);
      let upload = mkSensor(l.upload);
      const explicit = !!(download || upload);
      // Fall back to whichever endpoint publishes throughput: the far end
      // first (a WAN modem's own sensors describe its uplink), then the near.
      if (!explicit) {
        download = to.download || from.download;
        upload = to.upload || from.upload;
      }

      return {
        idx: i,
        from,
        to,
        download,
        upload,
        explicit,
        label: l.label || null,
        wireless: !!l.wireless,
        max_speed: num(l.max_speed, Math.max(from.max_speed, to.max_speed)),
      };
    });

    const tracked = new Set();
    const track = (sensor) => {
      if (sensor && sensor.entity) tracked.add(sensor.entity);
    };
    nodes.forEach((n) => {
      track(n.download);
      track(n.upload);
      track(n.latency);
      track(n.secondary);
      if (n.state_entity) tracked.add(n.state_entity);
    });
    links.forEach((l) => {
      track(l.download);
      track(l.upload);
    });

    this._config = { ...opts, nodes, links, byId };
    this._tracked = [...tracked];
    this._built = false;
    this._nodeEls.clear();
    this._linkEls.clear();
    this._lastRatio.clear();
    this._render();
  }

  set hass(hass) {
    const prev = this._hass;
    this._hass = hass;
    if (!this._built) return;
    // Home Assistant hands every card a fresh hass object on every state
    // change anywhere in the system. Repainting the whole diagram each time
    // is wasted work, so only redraw when an entity this card draws moved.
    // The formatter is replaced when the language or a display precision changes.
    if (
      prev &&
      prev.formatEntityState === hass.formatEntityState &&
      !this._tracked.some((id) => prev.states[id] !== hass.states[id])
    ) {
      return;
    }
    this._updateValues();
  }

  // In rows of 50 px, for the masonry view.
  getCardSize() {
    if (!this._size) return 6;
    return Math.ceil(this._size.H / 50) + (this._config.title ? 1 : 0);
  }

  // For the sections view.
  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  connectedCallback() {
    if (this._config && !this._built) this._render();
    this._observe();
  }

  disconnectedCallback() {
    if (this._ro) this._ro.disconnect();
    this._ro = null;
    this._observed = null;
  }

  // ---------------------------------------------------------------- layout

  _statLines(node) {
    // Rates and a rate-less secondary value live inside the circle (like
    // the HA energy card's icon+value). Only latency, and a secondary value
    // that lost the inside slot to rates, spill out below the name.
    const hasRates = !!(node.download || node.upload);
    let lines = 0;
    if (node.latency) lines += 1;
    if (node.secondary && hasRates) lines += 1;
    return lines;
  }

  _layout() {
    const cfg = this._config;
    const R = cfg.node_radius;
    const levels = [...new Set(cfg.nodes.map((n) => n.level))].sort((a, b) => a - b);
    const rows = levels.map((lv) => cfg.nodes.filter((n) => n.level === lv));
    const widest = Math.max(...rows.map((r) => r.length));
    // Centre-to-centre spacing of neighbours in a row: a node box plus the
    // configured gap, but never so tight that the circles themselves touch
    // (which a large node_radius or a negative column_gap would otherwise do).
    const minGap = Math.max(2 * R + 8, NODE_WIDTH + cfg.column_gap);
    const W = Math.max(cfg.width, widest * minGap);

    // A node whose only link to an earlier level is shared with a sibling
    // (e.g. two mesh APs off the same wired AP) should fan out symmetrically
    // under that parent, not sit wherever plain declaration-order spacing
    // happens to put it — otherwise one child can land dead straight below
    // the parent while the other bends, making a perfectly symmetric mesh
    // read as lopsided. So each row (after the first) is positioned from the
    // barycenter of each node's already-placed parents.
    const parentsOf = new Map(cfg.nodes.map((n) => [n.id, []]));
    cfg.links.forEach((l) => {
      if (l.from.level < l.to.level) parentsOf.get(l.to.id).push(l.from);
    });

    let y = 14;
    rows.forEach((row) => {
      const statLines = Math.max(0, ...row.map((n) => this._statLines(n)));
      const cy = y + R + 2;

      const fallback = row.map((n, i) => (W * (i + 1)) / (row.length + 1));
      const want = row.map((n, i) => {
        const parents = parentsOf.get(n.id).filter((p) => p.x != null);
        return parents.length
          ? parents.reduce((s, p) => s + p.x, 0) / parents.length
          : fallback[i];
      });

      const xs = placeRow(want, minGap, minGap / 2, W - minGap / 2);
      row.forEach((n, i) => {
        n.x = xs[i];
        n.y = cy;
      });
      y += 2 * R + 8 + 18 + statLines * 16 + cfg.row_gap;
    });

    this._size = { W, H: y - cfg.row_gap + 14 };
  }

  _linkGeometry(link) {
    const cfg = this._config;
    const R = cfg.node_radius;
    const L = cfg.lane_offset;
    const a = link.from;
    const b = link.to;

    // Same level: a lateral link (mesh / stacked pair). Two straight lanes.
    if (a.level === b.level) {
      const dir = b.x > a.x ? 1 : -1;
      const inset = Math.sqrt(Math.max(0, R * R - L * L));
      const x1 = a.x + dir * inset;
      const x2 = b.x - dir * inset;
      return {
        down: cubic(x1, a.y - L, x1, a.y - L, x2, b.y - L, x2, b.y - L),
        up: cubic(x1, a.y + L, x1, a.y + L, x2, b.y + L, x2, b.y + L),
        label: { place: "above", x: (x1 + x2) / 2, y: a.y - L - 3 },
      };
    }

    // Vertical link between levels, drawn the way the HA energy card draws
    // its flows: straight out of the node, one smooth bend, straight into
    // the next node — instead of an S-curve that bends at both ends.
    const inset = Math.sqrt(Math.max(0, R * R - L * L));
    const y1 = a.y + inset;
    const y2 = b.y - inset;
    const span = Math.max(0, y2 - y1);
    const lead = Math.min(clamp(span * 0.3, 10, 34), span * 0.4);
    const bendH = Math.max(span - 2 * lead, span * 0.2);

    const elbow = (x1, x2) => {
      const yA = y1 + lead;
      const yB = yA + bendH;
      return (
        `M ${x1} ${y1} L ${x1} ${yA} ` +
        `C ${x1} ${yA + bendH * 0.55}, ${x2} ${yB - bendH * 0.55}, ${x2} ${yB} ` +
        `L ${x2} ${y2}`
      );
    };

    const dx1 = a.x - L;
    const dx2 = b.x - L;
    const ux1 = a.x + L;
    const ux2 = b.x + L;

    // Just above the lower node there is nothing but this link's own lanes,
    // unless other links end there as well.
    const alone = cfg.links.filter((l) => l.to === b && l.from.level < b.level).length === 1;
    return {
      down: elbow(dx1, dx2),
      up: elbow(ux1, ux2),
      label: alone
        ? { place: "end", x: b.x, y: y2 - 3 }
        : { place: "middle", x: (a.x + b.x) / 2, y: y1 + lead + bendH / 2 },
    };
  }

  // ---------------------------------------------------------------- render

  _render() {
    const cfg = this._config;
    if (!cfg) return;
    this._layout();
    const { W, H } = this._size;

    this.shadowRoot.innerHTML = `
      <style>${this._styles()}</style>
      <ha-card>
        ${cfg.title ? `<h1 class="card-header">${esc(cfg.title)}</h1>` : ""}
        <div class="content">
          <div class="viewport">
            <div class="stage" style="width:${W}px;height:${H}px">
              <svg class="links" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"></svg>
            </div>
          </div>
        </div>
      </ha-card>
    `;

    const stage = this.shadowRoot.querySelector(".stage");
    const svg = this.shadowRoot.querySelector("svg.links");

    svg.innerHTML = cfg.links.map((l) => this._linkMarkup(l)).join("");
    stage.insertAdjacentHTML("beforeend", cfg.links.map((l) => this._linkLabelMarkup(l)).join(""));
    stage.insertAdjacentHTML("beforeend", cfg.nodes.map((n) => this._nodeMarkup(n)).join(""));

    this._cacheElements();
    this._wireTaps();
    this._built = true;
    this._observe();
    this._fit();
    if (this._hass) this._updateValues();
  }

  _linkMarkup(link) {
    const g = this._linkGeometry(link);
    link._geom = g;
    const cls = `lane${link.wireless ? " wireless" : ""}`;
    // Flow dots use the same technique as the HA energy card: a small circle
    // riding an <mpath> reference to the lane's own path.
    const dots = (dir) => {
      const out = [];
      const pathId = `lane-${link.idx}-${dir}`;
      for (let i = 0; i < this._config.dots; i++) {
        const rev = dir === "up"
          ? ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"'
          : "";
        out.push(
          `<circle class="dot ${dir}" r="2.6" data-dir="${dir}">` +
            `<animateMotion dur="4s" begin="0s" repeatCount="indefinite"${rev}>` +
              `<mpath xlink:href="#${pathId}"></mpath>` +
            `</animateMotion>` +
          `</circle>`
        );
      }
      return out.join("");
    };
    return (
      `<g class="link" data-key="${link.idx}">` +
        `<path id="lane-${link.idx}-down" class="${cls} down" vector-effect="non-scaling-stroke" d="${g.down}"></path>` +
        `<path id="lane-${link.idx}-up" class="${cls} up" vector-effect="non-scaling-stroke" d="${g.up}"></path>` +
        dots("down") +
        dots("up") +
      `</g>`
    );
  }

  _linkLabelMarkup(link) {
    if (!link.explicit && !link.label) return "";
    const { place, x, y } = link._geom.label;
    return (
      `<div class="link-label ${place}" data-key="${link.idx}" style="left:${x}px;top:${y}px">` +
        (link.label ? `<span class="link-name">${esc(link.label)}</span>` : "") +
        (link.explicit
          ? `<span class="rate down" data-role="down">—</span>` +
            `<span class="rate up" data-role="up">—</span>`
          : "") +
      `</div>`
    );
  }

  _nodeMarkup(node) {
    const R = this._config.node_radius;
    const hasRates = !!(node.download || node.upload);

    // Like the HA energy card's circles (icon + value stacked inside a
    // bordered ring): rates take the inside slot when present, otherwise a
    // secondary value fills it. Whatever doesn't fit spills below the name.
    let inside = "";
    if (hasRates) {
      inside =
        (node.download
          ? `<div class="rate-line down"><ha-icon class="small" icon="mdi:arrow-down"></ha-icon><span data-role="download">—</span></div>`
          : "") +
        (node.upload
          ? `<div class="rate-line up"><ha-icon class="small" icon="mdi:arrow-up"></ha-icon><span data-role="upload">—</span></div>`
          : "");
    } else if (node.secondary) {
      inside = `<div class="rate-line"><span data-role="secondary-inside">—</span></div>`;
    }

    const stats = [];
    if (node.latency) {
      stats.push(`<div class="stat"><span data-role="latency">—</span></div>`);
    }
    if (node.secondary && hasRates) {
      stats.push(`<div class="stat muted"><span data-role="secondary">—</span></div>`);
    }

    // Only a circle that actually opens something should be reachable by
    // keyboard and announced as a button; the rest are decorative, since the
    // name underneath already carries the node's identity.
    const tappable = !!this._tapEntity(node);
    const tapAttrs = tappable
      ? ` tabindex="0" role="button" aria-label="${esc(node.name)}"`
      : "";

    return (
      `<div class="node" data-id="${esc(node.id)}" style="left:${node.x}px;top:${node.y}px;--node-color:${esc(node.color)}">` +
        `<div class="circle${tappable ? " tappable" : ""}"${tapAttrs} style="width:${2 * R}px;height:${2 * R}px">` +
          `<ha-icon icon="${esc(node.icon)}"></ha-icon>` +
          inside +
        `</div>` +
        `<div class="name">${esc(node.name)}</div>` +
        `<div class="stats">${stats.join("")}</div>` +
      `</div>`
    );
  }

  _tapEntity(node) {
    return (
      node.entity ||
      node.state_entity ||
      (node.download && node.download.entity) ||
      (node.upload && node.upload.entity) ||
      (node.latency && node.latency.entity) ||
      (node.secondary && node.secondary.entity) ||
      null
    );
  }

  _cacheElements() {
    const root = this.shadowRoot;
    // Nodes are emitted in config order, so pair them off positionally rather
    // than by attribute selector — ids come from user YAML and may contain
    // anything.
    const nodeEls = root.querySelectorAll(".node");
    this._nodeEls.clear();
    this._config.nodes.forEach((n, i) => {
      const el = nodeEls[i];
      this._nodeEls.set(n.id, {
        root: el,
        latency: el.querySelector('[data-role="latency"]'),
        download: el.querySelector('[data-role="download"]'),
        upload: el.querySelector('[data-role="upload"]'),
        secondary: el.querySelector('[data-role="secondary"]'),
        secondaryInside: el.querySelector('[data-role="secondary-inside"]'),
      });
    });

    this._linkEls.clear();
    this._config.links.forEach((l) => {
      const g = root.querySelector(`g.link[data-key="${l.idx}"]`);
      const label = root.querySelector(`.link-label[data-key="${l.idx}"]`);
      this._linkEls.set(l.idx, {
        group: g,
        down: {
          path: g.querySelector("path.down"),
          dots: [...g.querySelectorAll('circle.dot[data-dir="down"]')],
          label: label ? label.querySelector('[data-role="down"]') : null,
        },
        up: {
          path: g.querySelector("path.up"),
          dots: [...g.querySelectorAll('circle.dot[data-dir="up"]')],
          label: label ? label.querySelector('[data-role="up"]') : null,
        },
      });
    });
  }

  _wireTaps() {
    this._config.nodes.forEach((n) => {
      const entityId = this._tapEntity(n);
      if (!entityId) return;
      const el = this._nodeEls.get(n.id).root.querySelector(".circle");
      const fire = () => {
        this.dispatchEvent(
          new CustomEvent("hass-more-info", {
            bubbles: true,
            composed: true,
            detail: { entityId },
          })
        );
      };
      el.addEventListener("click", fire);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          fire();
        }
      });
    });
  }

  // ---------------------------------------------------------------- values

  _updateValues() {
    const cfg = this._config;
    const hass = this._hass;
    if (!hass) return;

    cfg.nodes.forEach((n) => {
      const els = this._nodeEls.get(n.id);
      if (!els) return;

      if (els.latency) {
        const r = readSensor(hass, n.latency);
        els.latency.textContent = fmtLatency(r, hass.locale);
      }
      if (els.download) {
        els.download.textContent = fmtRate(toMbps(readSensor(hass, n.download)), hass.locale);
      }
      if (els.upload) {
        els.upload.textContent = fmtRate(toMbps(readSensor(hass, n.upload)), hass.locale);
      }
      if (els.secondary || els.secondaryInside) {
        const text = fmtState(hass, n.secondary, n.secondary_unit);
        if (els.secondary) els.secondary.textContent = text;
        if (els.secondaryInside) els.secondaryInside.textContent = text;
      }

      let offline = false;
      if (n.state_entity) {
        const st = hass.states[n.state_entity];
        offline = !st || OFFLINE_STATES.has(String(st.state).toLowerCase());
      }
      els.root.classList.toggle("offline", offline);
      n._offline = offline;
    });

    cfg.links.forEach((l) => this._updateLink(l));
  }

  _updateLink(link) {
    const els = this._linkEls.get(link.idx);
    if (!els) return;
    const dead = link.from._offline || link.to._offline;

    ["down", "up"].forEach((dir) => {
      const sensor = dir === "down" ? link.download : link.upload;
      const mbps = dead ? 0 : toMbps(readSensor(this._hass, sensor));
      const lane = els[dir];

      if (lane.label) lane.label.textContent = fmtRate(mbps, this._hass.locale);

      const active = mbps != null && mbps >= this._config.min_speed;
      lane.path.classList.toggle("idle", !active);

      if (!active) {
        lane.dots.forEach((d) => d.setAttribute("opacity", "0"));
        this._lastRatio.set(`${link.idx}-${dir}`, -1);
        return;
      }

      const max = Math.max(link.max_speed, 1);
      const ratio = clamp(Math.log10(1 + mbps) / Math.log10(1 + max), 0, 1);
      const dur =
        this._config.max_duration -
        (this._config.max_duration - this._config.min_duration) * ratio;

      lane.dots.forEach((d) => {
        d.setAttribute("opacity", "1");
        d.setAttribute("r", (2.6 + ratio * 1.2).toFixed(2));
      });

      // Only touch the animation when the rate has moved meaningfully,
      // so steady traffic doesn't make the dots stutter on every poll.
      const prev = this._lastRatio.get(`${link.idx}-${dir}`);
      if (prev == null || Math.abs(ratio - prev) > 0.06) {
        this._lastRatio.set(`${link.idx}-${dir}`, ratio);
        lane.dots.forEach((d, i) => {
          const anim = d.querySelector("animateMotion");
          if (!anim) return;
          anim.setAttribute("dur", `${dur.toFixed(2)}s`);
          anim.setAttribute("begin", `${(-(i * dur) / lane.dots.length).toFixed(2)}s`);
        });
      }
    });
  }

  // ---------------------------------------------------------------- sizing

  _observe() {
    if (!this.shadowRoot || typeof ResizeObserver === "undefined") return;
    const vp = this.shadowRoot.querySelector(".viewport");
    // _render() replaces the shadow tree wholesale, so re-point the observer
    // at the new viewport — otherwise it keeps watching a detached node and
    // the card stops rescaling after a config change.
    if (!vp || this._observed === vp) return;
    if (!this._ro) this._ro = new ResizeObserver(() => this._fit());
    else this._ro.disconnect();
    this._ro.observe(vp);
    this._observed = vp;
  }

  _fit() {
    const vp = this.shadowRoot.querySelector(".viewport");
    const stage = this.shadowRoot.querySelector(".stage");
    if (!vp || !stage || !this._size) return;
    const avail = vp.clientWidth;
    if (!avail) return;
    const { W, H } = this._size;
    // Smaller than this nobody can read it, so a wide network scrolls instead.
    const scale = clamp(avail / W, 0.4, 1.5);
    const spare = avail - W * scale;
    stage.style.transform = `translateX(${Math.max(0, spare / 2)}px) scale(${scale})`;
    vp.style.height = `${H * scale}px`;
    vp.style.overflowX = spare < -1 ? "auto" : "hidden";
    vp.scrollLeft = Math.max(0, -spare / 2);
  }

  // ---------------------------------------------------------------- styles

  _styles() {
    // Visual language borrowed straight from HA's own Energy Distribution
    // card: a bordered circle per node with its icon + value stacked inside,
    // a muted label underneath, and flow lines that run straight out of a
    // node, bend once, and run straight into the next — with small solid dots
    // riding each lane to show live throughput.
    return `
      :host { display: block; --mdc-icon-size: 24px; }
      ha-card { overflow: hidden; }
      .content { padding: 4px 8px 12px; position: relative; }
      .viewport { position: relative; width: 100%; overflow: hidden; }
      .stage { position: absolute; top: 0; left: 0; transform-origin: top left; }
      svg.links { position: absolute; top: 0; left: 0; overflow: visible; }

      .lane {
        fill: none;
        stroke-width: 1.6;
        stroke-linecap: round;
        opacity: 0.55;
      }
      .lane.down { stroke: var(--nfc-down-color, #2196f3); }
      .lane.up { stroke: var(--nfc-up-color, #ff9800); }
      .lane.wireless { stroke-dasharray: 5 5; opacity: 0.45; }
      .lane.idle { opacity: 0.16; }

      .dot.down { fill: var(--nfc-down-color, #2196f3); }
      .dot.up { fill: var(--nfc-up-color, #ff9800); }

      .node {
        position: absolute;
        width: ${NODE_WIDTH}px;
        margin-left: ${-NODE_WIDTH / 2}px;
        margin-top: ${-this._config.node_radius}px;
        text-align: center;
        transition: opacity 180ms ease;
      }
      .node.offline { opacity: 0.35; }

      .circle {
        margin: 0 auto;
        border-radius: var(--ha-border-radius-circle, 50%);
        border: 2px solid var(--node-color);
        background: var(--card-background-color, var(--ha-card-background, #fff));
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        font-size: var(--ha-font-size-s, 12px);
        line-height: 1.15;
        color: var(--primary-text-color);
        position: relative;
      }
      .circle.tappable { cursor: pointer; }
      .circle.tappable:hover { background: color-mix(in srgb, var(--node-color) 12%, var(--card-background-color, #fff)); }
      .circle:focus-visible { outline: 2px solid var(--node-color); outline-offset: 3px; }
      .circle > ha-icon:first-child { --mdc-icon-size: 22px; width: 22px; height: 22px; color: var(--node-color); padding-bottom: 1px; }

      .rate-line {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 1px;
        max-width: calc(100% - 8px);
        font-size: 9px;
        line-height: 11px;
        white-space: nowrap;
      }
      .rate-line > span { overflow: hidden; text-overflow: ellipsis; }
      .rate-line ha-icon.small { --mdc-icon-size: 10px; width: 10px; height: 10px; }
      .rate-line.down { color: var(--nfc-down-color, #2196f3); }
      .rate-line.up { color: var(--nfc-up-color, #ff9800); }

      /* The lanes run down past the node's own caption, so give the text a
         background in the card colour: the line breaks cleanly behind it
         instead of striking through the words. */
      .name {
        display: inline-block;
        max-width: 100%;
        box-sizing: border-box;
        padding: 0 4px;
        margin-top: 6px;
        background: var(--card-background-color, var(--ha-card-background, #fff));
        font-size: var(--ha-font-size-s, 12px);
        line-height: 14px;
        color: var(--secondary-text-color);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        vertical-align: bottom;
      }
      .stats { margin-top: 1px; }
      .stat {
        font-size: 11px;
        line-height: 15px;
        color: var(--secondary-text-color);
        white-space: nowrap;
      }
      .stat > span {
        padding: 0 4px;
        background: var(--card-background-color, var(--ha-card-background, #fff));
      }
      .stat.muted { opacity: 0.75; }

      .link-label {
        position: absolute;
        transform: translate(11px, -50%);
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        font-size: 10px;
        line-height: 13px;
        white-space: nowrap;
        pointer-events: none;
      }
      .link-label.end { transform: translate(11px, -100%); }
      .link-label.above { transform: translate(-50%, -100%); align-items: center; }
      .link-label > span {
        padding: 0 3px;
        background: var(--card-background-color, var(--ha-card-background, #fff));
      }
      .link-label .link-name { color: var(--secondary-text-color); }
      .link-label .rate::before { margin-right: 2px; font-size: 10px; }
      .link-label .rate.down { color: var(--nfc-down-color, #2196f3); }
      .link-label .rate.down::before { content: "\\2193"; }
      .link-label .rate.up { color: var(--nfc-up-color, #ff9800); }
      .link-label .rate.up::before { content: "\\2191"; }

      @media (prefers-reduced-motion: reduce) {
        .dot { display: none; }
        .lane { opacity: 0.7; }
      }
    `;
  }
}

if (!customElements.get("network-flow-card")) {
  customElements.define("network-flow-card", NetworkFlowCard);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: "network-flow-card",
  name: "Network Flow Card",
  description: "Network topology with live throughput animation, styled after the power flow card.",
  preview: true,
  documentationURL: "https://github.com/potat0man/home-assistant-network-flow-card",
});

console.info(
  `%c NETWORK-FLOW-CARD %c v${CARD_VERSION} `,
  "color:#fff;background:#0559c9;font-weight:700",
  "color:#0559c9;background:#eee"
);
