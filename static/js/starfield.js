/**
 * Astronomically grounded real-time starfield projection for Earth's horizons.
 * Computes GMST, Local Sidereal Time, and horizontal (Altitude, Azimuth) coordinates
 * from J2000 Right Ascension & Declination for the current camera location and UTC time.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// Brightest real stars (J2000 RA deg, Dec deg, visual magnitude, spectral hex color, name, constellation)
export const BRIGHT_STARS = [
  { name: "Sirius", con: "CMa", ra: 101.287, dec: -16.716, mag: -1.46, color: "#cad8ff" },
  { name: "Canopus", con: "Car", ra: 95.988, dec: -52.696, mag: -0.74, color: "#fff4e8" },
  { name: "Rigil Kentaurus", con: "Cen", ra: 219.902, dec: -60.834, mag: -0.27, color: "#fff2cc" },
  { name: "Arcturus", con: "Boo", ra: 213.915, dec: 19.182, mag: -0.05, color: "#ffd2a1" },
  { name: "Vega", con: "Lyr", ra: 279.235, dec: 38.784, mag: 0.03, color: "#dbe6ff" },
  { name: "Capella", con: "Aur", ra: 79.172, dec: 45.998, mag: 0.08, color: "#fff4d6" },
  { name: "Rigel", con: "Ori", ra: 78.634, dec: -8.202, mag: 0.13, color: "#bfd4ff" },
  { name: "Procyon", con: "CMi", ra: 114.825, dec: 5.225, mag: 0.34, color: "#fff8eb" },
  { name: "Achernar", con: "Eri", ra: 24.429, dec: -57.237, mag: 0.46, color: "#bfd4ff" },
  { name: "Betelgeuse", con: "Ori", ra: 88.793, dec: 7.407, mag: 0.50, color: "#ffb884" },
  { name: "Hadar", con: "Cen", ra: 210.956, dec: -60.373, mag: 0.61, color: "#b6ceff" },
  { name: "Altair", con: "Aql", ra: 297.696, dec: 8.868, mag: 0.76, color: "#eef2ff" },
  { name: "Acrux", con: "Cru", ra: 186.650, dec: -63.099, mag: 0.76, color: "#b6ceff" },
  { name: "Aldebaran", con: "Tau", ra: 68.980, dec: 16.509, mag: 0.86, color: "#ffc28e" },
  { name: "Antares", con: "Sco", ra: 247.352, dec: -26.432, mag: 0.96, color: "#ffae78" },
  { name: "Spica", con: "Vir", ra: 201.298, dec: -11.161, mag: 0.97, color: "#b8cfff" },
  { name: "Pollux", con: "Gem", ra: 116.329, dec: 28.026, mag: 1.14, color: "#ffdcb4" },
  { name: "Fomalhaut", con: "PsA", ra: 344.413, dec: -29.622, mag: 1.16, color: "#eef2ff" },
  { name: "Deneb", con: "Cyg", ra: 310.358, dec: 45.280, mag: 1.25, color: "#e6eeff" },
  { name: "Mimosa", con: "Cru", ra: 191.930, dec: -59.689, mag: 1.25, color: "#b8cfff" },
  { name: "Regulus", con: "Leo", ra: 152.093, dec: 11.967, mag: 1.35, color: "#cadbff" },
  { name: "Adhara", con: "CMa", ra: 104.656, dec: -28.972, mag: 1.50, color: "#b8cfff" },
  { name: "Castor", con: "Gem", ra: 113.650, dec: 31.888, mag: 1.58, color: "#eef2ff" },
  { name: "Gacrux", con: "Cru", ra: 187.791, dec: -57.113, mag: 1.63, color: "#ffba8a" },
  { name: "Shaula", con: "Sco", ra: 263.402, dec: -37.104, mag: 1.63, color: "#b8cfff" },
  { name: "Bellatrix", con: "Ori", ra: 81.283, dec: 6.350, mag: 1.64, color: "#c2d4ff" },
  { name: "Elnath", con: "Tau", ra: 81.573, dec: 28.607, mag: 1.65, color: "#cadbff" },
  { name: "Alnilam", con: "Ori", ra: 84.053, dec: -1.202, mag: 1.69, color: "#bfd4ff" },
  { name: "Alnair", con: "Gru", ra: 332.058, dec: -46.961, mag: 1.74, color: "#cadbff" },
  { name: "Alnitak", con: "Ori", ra: 85.190, dec: -1.943, mag: 1.77, color: "#bfd4ff" },
  { name: "Alioth", con: "UMa", ra: 193.507, dec: 55.960, mag: 1.77, color: "#f1f5ff" },
  { name: "Dubhe", con: "UMa", ra: 165.932, dec: 61.751, mag: 1.79, color: "#ffdfb4" },
  { name: "Mirfak", con: "Per", ra: 51.081, dec: 49.861, mag: 1.80, color: "#fff4d9" },
  { name: "Kaus Australis", con: "Sgr", ra: 276.043, dec: -34.385, mag: 1.85, color: "#cadbff" },
  { name: "Alkaid", con: "UMa", ra: 206.885, dec: 49.313, mag: 1.86, color: "#c2d4ff" },
  { name: "Polaris", con: "UMi", ra: 37.954, dec: 89.264, mag: 1.98, color: "#fff4db" },
  { name: "Mintaka", con: "Ori", ra: 83.002, dec: -0.299, mag: 2.23, color: "#bfd4ff" },
  { name: "Merak", con: "UMa", ra: 165.460, dec: 56.382, mag: 2.37, color: "#eef2ff" },
  { name: "Phecda", con: "UMa", ra: 178.458, dec: 53.695, mag: 2.44, color: "#eef2ff" },
  { name: "Mizar", con: "UMa", ra: 200.981, dec: 54.925, mag: 2.23, color: "#eef2ff" },
  { name: "Megrez", con: "UMa", ra: 183.856, dec: 57.033, mag: 3.31, color: "#eef2ff" },
  { name: "Schedar", con: "Cas", ra: 10.127, dec: 56.537, mag: 2.23, color: "#ffd8a8" },
  { name: "Caph", con: "Cas", ra: 2.295, dec: 59.150, mag: 2.27, color: "#fff4dc" },
  { name: "Cih", con: "Cas", ra: 14.177, dec: 60.717, mag: 2.47, color: "#bfd4ff" },
  { name: "Ruchbah", con: "Cas", ra: 21.454, dec: 60.235, mag: 2.68, color: "#eef2ff" },
  { name: "Segin", con: "Cas", ra: 28.599, dec: 63.670, mag: 3.37, color: "#c2d4ff" },
  { name: "Saiph", con: "Ori", ra: 86.939, dec: -9.670, mag: 2.09, color: "#bfd4ff" },
  { name: "Delta Crucis", con: "Cru", ra: 183.786, dec: -58.749, mag: 2.80, color: "#b8cfff" },
  { name: "Hamal", con: "Ari", ra: 31.793, dec: 23.462, mag: 2.00, color: "#ffd8a8" },
  { name: "Alpheratz", con: "And", ra: 2.097, dec: 29.091, mag: 2.06, color: "#d5e2ff" },
  { name: "Kochab", con: "UMi", ra: 222.676, dec: 74.156, mag: 2.08, color: "#ffc68c" },
  { name: "Rasalhague", con: "Oph", ra: 263.734, dec: 12.560, mag: 2.07, color: "#eef2ff" },
  { name: "Algol", con: "Per", ra: 47.042, dec: 40.956, mag: 2.12, color: "#cadbff" },
  { name: "Denebola", con: "Leo", ra: 177.265, dec: 14.572, mag: 2.13, color: "#eef2ff" },
  { name: "Nunki", con: "Sgr", ra: 283.816, dec: -26.297, mag: 2.05, color: "#bfd4ff" },
];

const STAR_INDEX = new Map(BRIGHT_STARS.map((s) => [s.name, s]));

// Recognizable constellation asterism lines
const CONSTELLATION_LINES = [
  // Ursa Major (Big Dipper)
  ["Dubhe", "Merak"],
  ["Merak", "Phecda"],
  ["Phecda", "Megrez"],
  ["Megrez", "Dubhe"],
  ["Megrez", "Alioth"],
  ["Alioth", "Mizar"],
  ["Mizar", "Alkaid"],
  // Cassiopeia (W)
  ["Caph", "Schedar"],
  ["Schedar", "Cih"],
  ["Cih", "Ruchbah"],
  ["Ruchbah", "Segin"],
  // Orion
  ["Betelgeuse", "Bellatrix"],
  ["Betelgeuse", "Alnitak"],
  ["Bellatrix", "Mintaka"],
  ["Mintaka", "Alnilam"],
  ["Alnilam", "Alnitak"],
  ["Alnitak", "Saiph"],
  ["Mintaka", "Rigel"],
  ["Saiph", "Rigel"],
  // Crux (Southern Cross)
  ["Gacrux", "Acrux"],
  ["Mimosa", "Delta Crucis"],
];

// Deterministic seeded background Milky Way / deep-sky starfield (420 stars)
function buildFieldStars(count = 420) {
  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const out = [];
  const tints = ["#ffffff", "#dbeafe", "#fef3c7", "#e0e7ff", "#fde68a"];
  for (let i = 0; i < count; i++) {
    const ra = rand() * 360;
    // Uniform spherical distribution in declination
    const dec = Math.asin(2 * rand() - 1) * RAD2DEG;
    const mag = 2.6 + rand() * 3.1;
    out.push({
      ra,
      dec,
      mag,
      color: tints[i % tints.length],
      phase: rand() * Math.PI * 2,
    });
  }
  return out;
}

const FIELD_STARS = buildFieldStars(420);

export function computeGMSTDegrees(date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const d = jd - 2451545.0;
  return (((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360;
}

/**
 * Exact equatorial-to-horizontal coordinate conversion for an observer at (latDeg, lngDeg).
 * Returns { altDeg, azDeg, east, north, up } where azDeg=0 is North, 90 is East.
 */
export function computeStarHorizontalCoords(raDeg, decDeg, latDeg, lngDeg, date = new Date()) {
  const gmst = computeGMSTDegrees(date);
  const lst = (((gmst + lngDeg) % 360) + 360) % 360;
  const ha = (lst - raDeg) * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinDec = Math.sin(dec);
  const cosDec = Math.cos(dec);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const cosHA = Math.cos(ha);
  const sinHA = Math.sin(ha);

  const up = sinLat * sinDec + cosLat * cosDec * cosHA;
  const east = -cosDec * sinHA;
  const north = cosLat * sinDec - sinLat * cosDec * cosHA;

  const altDeg = Math.asin(Math.max(-1, Math.min(1, up))) * RAD2DEG;
  const azDeg = (((Math.atan2(east, north) * RAD2DEG) % 360) + 360) % 360;

  return { altDeg, azDeg, east, north, up };
}

function compassDirection(azDeg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(azDeg / 45) % 8];
}

export function getVisibleHorizonSummary(latDeg, lngDeg, date = new Date()) {
  const visible = [];
  for (const s of BRIGHT_STARS) {
    const h = computeStarHorizontalCoords(s.ra, s.dec, latDeg, lngDeg, date);
    if (h.altDeg > 5 && s.mag <= 2.0) {
      visible.push({
        name: s.name,
        con: s.con,
        mag: s.mag,
        altDeg: Math.round(h.altDeg),
        dir: compassDirection(h.azDeg),
      });
    }
  }
  visible.sort((a, b) => a.mag - b.mag);
  return visible.slice(0, 5);
}

export class HorizonStarfield {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.lastView = { lat: 28.6139, lng: 77.209, zoom: 11, pitch: 0, bearing: 0 };
    this.globeEnabled = true;
    this.style = "street";
    this._rafScheduled = false;
    this._cleared = false;
    this._logicalW = 0;
    this._logicalH = 0;
  }

  resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this._logicalW = w;
    this._logicalH = h;
    const tw = Math.round(w * dpr);
    const th = Math.round(h * dpr);
    if (this.canvas.width !== tw || this.canvas.height !== th) {
      this.canvas.width = tw;
      this.canvas.height = th;
    }
  }

  update(view, globeEnabled, styleName) {
    if (view) this.lastView = view;
    this.globeEnabled = Boolean(globeEnabled);
    this.style = styleName || "street";
    const { zoom, pitch = 0 } = this.lastView;
    const showInGlobe = this.globeEnabled && zoom <= 6.0;
    const showInTiltSky = pitch >= 40 && (this.style === "dark" || this.style === "satellite");
    if (!showInGlobe && !showInTiltSky && this._cleared) {
      return;
    }
    if (!this._rafScheduled) {
      this._rafScheduled = true;
      requestAnimationFrame(() => {
        this._rafScheduled = false;
        this.draw();
      });
    }
  }

  draw() {
    if (!this.canvas || !this.ctx) return;
    const { lat, lng, zoom, pitch = 0, bearing = 0 } = this.lastView;
    const showInGlobe = this.globeEnabled && zoom <= 6.0;
    const showInTiltSky = pitch >= 40 && (this.style === "dark" || this.style === "satellite");

    if (!showInGlobe && !showInTiltSky) {
      if (!this._cleared && this.canvas.width > 0 && this.canvas.height > 0) {
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      this._cleared = true;
      return;
    }

    this._cleared = false;
    this.resize();

    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = this.canvas.width / dpr;
    const h = this.canvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const globeAlpha = showInGlobe
      ? Math.max(0, Math.min(1, (6.0 - zoom) / 2.2))
      : Math.max(0, Math.min(0.85, (pitch - 38) / 22));

    // Deep-space radial glow
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.12, w * 0.5, h * 0.48, Math.max(w, h) * 0.75);
    bgGrad.addColorStop(0, `rgba(12, 27, 56, ${0.95 * globeAlpha})`);
    bgGrad.addColorStop(1, `rgba(2, 6, 20, ${0.98 * globeAlpha})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const now = new Date();
    const bRad = bearing * DEG2RAD;
    const cosB = Math.cos(bRad);
    const sinB = Math.sin(bRad);
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(w, h) * 0.55;
    const earthDiscRadius = showInGlobe ? Math.min(w, h) * (0.14 + Math.max(0, zoom) * 0.085) : 0;

    const projectStar = (ra, dec) => {
      const horiz = computeStarHorizontalCoords(ra, dec, lat, lng, now);
      // Stars visible around and above the horizons of Earth (alt >= -28 deg)
      if (horiz.up < -0.46) return null;

      // Rotate into camera frame where camRight = East at bearing=0, camUp = North at bearing=0
      const camRight = horiz.east * cosB - horiz.north * sinB;
      const camUp = horiz.east * sinB + horiz.north * cosB;
      const len = Math.hypot(camRight, camUp) || 1e-6;

      // Map altitude [-28..+90] smoothly across the sky ring outside Earth's horizon
      const radialNorm = Math.max(0.05, Math.min(1.0, (90 - horiz.altDeg) / 118));
      const r = earthDiscRadius * 0.85 + radialNorm * (maxR - earthDiscRadius * 0.65);

      const x = cx + (camRight / len) * r;
      const y = cy - (camUp / len) * r;
      if (x < -30 || x > w + 30 || y < -30 || y > h + 30) return null;
      return { x, y, altDeg: horiz.altDeg, azDeg: horiz.azDeg };
    };

    // Draw background Milky Way & field stars
    for (const st of FIELD_STARS) {
      const p = projectStar(st.ra, st.dec);
      if (!p) continue;
      const radius = Math.max(0.55, (6.0 - st.mag) * 0.34);
      const alpha = Math.min(0.85, Math.max(0.18, (6.2 - st.mag) / 4.2)) * globeAlpha;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = st.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Project bright named stars
    const projectedNamed = new Map();
    for (const st of BRIGHT_STARS) {
      const p = projectStar(st.ra, st.dec);
      if (p) projectedNamed.set(st.name, { ...st, ...p });
    }

    // Draw constellation stick lines gently
    ctx.strokeStyle = `rgba(147, 197, 253, ${0.22 * globeAlpha})`;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (const [aName, bName] of CONSTELLATION_LINES) {
      const a = projectedNamed.get(aName);
      const b = projectedNamed.get(bName);
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < maxR * 0.7) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.stroke();

    // Draw bright stars + subtle glow + labels for top stars
    ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
    for (const st of projectedNamed.values()) {
      const radius = Math.max(1.1, (2.8 - st.mag) * 0.72);
      if (st.mag <= 1.2) {
        const glow = ctx.createRadialGradient(st.x, st.y, 0, st.x, st.y, radius * 4.5);
        glow.addColorStop(0, `rgba(219, 234, 254, ${0.55 * globeAlpha})`);
        glow.addColorStop(1, "rgba(219, 234, 254, 0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(st.x, st.y, radius * 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = Math.min(1, 0.95 * globeAlpha);
      ctx.fillStyle = st.color;
      ctx.beginPath();
      ctx.arc(st.x, st.y, radius, 0, Math.PI * 2);
      ctx.fill();

      if (st.mag <= 1.0 || st.name === "Polaris" || st.name === "Acrux") {
        ctx.globalAlpha = 0.65 * globeAlpha;
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(st.name, st.x + radius + 4, st.y + 3);
      }
    }

    ctx.restore();
  }
}
