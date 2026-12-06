import crypto from "node:crypto";
import fs, { promises } from "node:fs";
import path from "node:path";
const REGIONS = [
  { code: "NCR", name: "Metro Manila (NCR)", minWageCentavos: 75500, smallBusinessMinWageCentavos: 71800, smallBusinessMaxHeadcount: 15 },
  { code: "CAR", name: "Cordillera (CAR)", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R1", name: "Region I — Ilocos", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R2", name: "Region II — Cagayan Valley", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R3", name: "Region III — Central Luzon", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R4A", name: "Region IV-A — CALABARZON", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R4B", name: "MIMAROPA", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R5", name: "Region V — Bicol", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R6", name: "Region VI — Western Visayas", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R7", name: "Region VII — Central Visayas", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R8", name: "Region VIII — Eastern Visayas", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R9", name: "Region IX — Zamboanga", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R10", name: "Region X — Northern Mindanao", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R11", name: "Region XI — Davao", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R12", name: "Region XII — SOCCSKSARGEN", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "R13", name: "Region XIII — Caraga", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null },
  { code: "BARMM", name: "BARMM", minWageCentavos: null, smallBusinessMinWageCentavos: null, smallBusinessMaxHeadcount: null }
];
function regionByCode(code) {
  return REGIONS.find((r) => r.code === code);
}
const DEFAULT_HOLIDAYS = [
  { date: "2026-01-01", name: "New Year’s Day", kind: "regular" },
  { date: "2026-02-17", name: "Chinese New Year", kind: "special" },
  { date: "2026-02-25", name: "EDSA People Power", kind: "special" },
  { date: "2026-03-20", name: "Eid’l Fitr", kind: "special" },
  { date: "2026-04-02", name: "Maundy Thursday", kind: "regular" },
  { date: "2026-04-03", name: "Good Friday", kind: "regular" },
  { date: "2026-04-04", name: "Black Saturday", kind: "special" },
  { date: "2026-04-09", name: "Day of Valor", kind: "regular" },
  { date: "2026-05-01", name: "Labor Day", kind: "regular" },
  { date: "2026-05-27", name: "Eid’l Adha", kind: "special" },
  { date: "2026-06-12", name: "Independence Day", kind: "regular" },
  { date: "2026-08-21", name: "Ninoy Aquino Day", kind: "special" },
  { date: "2026-08-31", name: "National Heroes Day", kind: "regular" },
  { date: "2026-11-01", name: "All Saints’ Day", kind: "special" },
  { date: "2026-11-30", name: "Bonifacio Day", kind: "regular" },
  { date: "2026-12-08", name: "Immaculate Conception", kind: "special" },
  { date: "2026-12-24", name: "Christmas Eve", kind: "special" },
  { date: "2026-12-25", name: "Christmas Day", kind: "regular" },
  { date: "2026-12-30", name: "Rizal Day", kind: "regular" },
  { date: "2026-12-31", name: "Last Day of the Year", kind: "special" }
];
const RULES_VERSION = "DOLE-BWC-2026.1";
const MULTIPLIERS = {
  ordinary: 1,
  rest: 1.3,
  special: 1.3,
  special_rest: 1.5,
  double_special: 1.5,
  regular: 2,
  regular_rest: 2.6,
  double_regular: 3
};
const NSD_MULTIPLIER = 1.1;
const OT_MULTIPLIER = 1.25;
const OT_PREMIUM_DAY_MULTIPLIER = 1.3;
const HOURS_PER_DAY = 8;
function entitlementGate(p) {
  const retailOrService = p.type === "retail_service" || p.type === "food";
  const holidayPayApplies = !(retailOrService && p.headcount < 10);
  const nsdApplies = !(retailOrService && p.headcount <= 5);
  const sildApplies = !(retailOrService && p.headcount <= 10);
  return {
    retailOrService,
    holidayPayApplies,
    nsdApplies,
    sildApplies,
    reasons: [
      { benefit: "holiday", applies: holidayPayApplies, article: "Labor Code Art. 94(a)" },
      { benefit: "nsd", applies: nsdApplies, article: "Omnibus Rules, Book III, Rule II" },
      { benefit: "sild", applies: sildApplies, article: "Handbook on Workers’ Statutory Monetary Benefits, Book III" }
    ]
  };
}
function weekdayOf(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function dayKindFor(date, isRestDay, holidays) {
  const h = holidays[date];
  if (!h) return isRestDay ? "rest" : "ordinary";
  if (h.kind === "regular") return isRestDay ? "regular_rest" : "regular";
  if (h.kind === "double_regular") return "double_regular";
  if (h.kind === "double_special") return "double_special";
  return isRestDay ? "special_rest" : "special";
}
function toDate(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}
function computeShift(input) {
  const gate = entitlementGate(input.profile);
  const holidayPayApplies = gate.holidayPayApplies || input.profile.honorExemptPremiums;
  const nsdApplies = gate.nsdApplies || input.profile.honorExemptPremiums;
  const start = toDate(input.date, input.start);
  let end = toDate(input.date, input.end);
  if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + 864e5);
  const hourly = input.dailyRateCentavos / HOURS_PER_DAY;
  const segments = [];
  let worked = 0;
  let otHours = 0;
  let nightHours = 0;
  let total = 0;
  let holidayPayApplied = false;
  let nsdApplied = false;
  let cursor = start;
  let guard = 0;
  while (cursor < end && guard++ < 96) {
    const nextHour = new Date(cursor);
    nextHour.setMinutes(0, 0, 0);
    nextHour.setHours(nextHour.getHours() + 1);
    const blockEnd = new Date(Math.min(nextHour.getTime(), end.getTime()));
    let remaining = (blockEnd.getTime() - cursor.getTime()) / 36e5;
    const key = dateKey(cursor);
    const isRest = input.restDay !== null && cursor.getDay() === input.restDay;
    const kind = dayKindFor(key, isRest, input.holidays);
    const m = holidayPayApplies ? MULTIPLIERS[kind] : isRest ? MULTIPLIERS.rest : 1;
    if (m > 1 && kind !== "rest") holidayPayApplied = true;
    const hour = cursor.getHours();
    const isNight = nsdApplies && (hour >= 22 || hour < 6);
    if (isNight) nsdApplied = true;
    const push = (portion, overtime) => {
      const ot = overtime ? m > 1 ? OT_PREMIUM_DAY_MULTIPLIER : OT_MULTIPLIER : 1;
      const amount = hourly * portion * m * (isNight ? NSD_MULTIPLIER : 1) * ot;
      total += amount;
      worked += portion;
      if (overtime) otHours += portion;
      if (isNight) nightHours += portion;
      segments.push({
        date: key,
        time: `${String(hour).padStart(2, "0")}:00`,
        hours: portion,
        dayKind: kind,
        dayMultiplier: m,
        night: isNight,
        overtime,
        amountCentavos: Math.round(amount)
      });
    };
    const beforeOT = Math.max(0, Math.min(remaining, HOURS_PER_DAY - worked));
    if (beforeOT > 0) {
      push(beforeOT, false);
      remaining -= beforeOT;
    }
    if (remaining > 0) push(remaining, true);
    cursor = blockEnd;
  }
  const hours = (end.getTime() - start.getTime()) / 36e5;
  const totalCentavos = Math.round(total);
  const baseCentavos = Math.round(hourly * hours);
  const startKind = dayKindFor(
    input.date,
    input.restDay !== null && weekdayOf(input.date) === input.restDay,
    input.holidays
  );
  return {
    hours,
    otHours,
    nightHours,
    baseCentavos,
    premiumCentavos: totalCentavos - baseCentavos,
    totalCentavos,
    effectiveMultiplier: baseCentavos > 0 ? totalCentavos / baseCentavos : 1,
    segments: mergeSegments(segments),
    gate,
    dayKind: startKind,
    overnight: dateKey(end) !== dateKey(start),
    holidayName: input.holidays[input.date]?.name ?? null,
    holidayPayApplied,
    nsdApplied,
    dailyRateCentavos: input.dailyRateCentavos
  };
}
function mergeSegments(segments) {
  const out = [];
  for (const seg of segments) {
    const prev = out[out.length - 1];
    if (prev && prev.date === seg.date && prev.dayKind === seg.dayKind && prev.night === seg.night && prev.overtime === seg.overtime) {
      const hours = prev.hours + seg.hours;
      const amount = prev.amountCentavos + seg.amountCentavos;
      out[out.length - 1] = { ...prev, hours, amountCentavos: amount, time: `${prev.time}–${addHour(seg.time)}` };
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}
function addHour(time) {
  const [h] = time.split(":").map(Number);
  return `${String((h + 1) % 24).padStart(2, "0")}:00`;
}
function computeWithPolicy(input) {
  const payable = computeShift(input);
  if (input.profile.honorExemptPremiums) return { payable, ifHonored: payable };
  const ifHonored = computeShift({ ...input, profile: { ...input.profile, honorExemptPremiums: true } });
  return { payable, ifHonored };
}
function holidayMap(holidays) {
  const map = {};
  for (const h of holidays) map[h.date] = h;
  return map;
}
function makeToken(secret, businessId, shiftId, subject, days = 14) {
  const exp = Date.now() + days * 864e5;
  const payload = `${businessId}|${shiftId}|${subject}|${exp}`;
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  return `${encoded}.${sign$1(secret, encoded)}`;
}
function tokenBusinessId(token) {
  return payloadParts(token)[0] ?? null;
}
function readToken(secret, token) {
  const [encoded, mac] = token.split(".");
  if (!encoded || !mac) return null;
  const expected = sign$1(secret, encoded);
  if (mac.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  const [businessId, shiftId, subject, exp] = payloadParts(token);
  if (!businessId || !shiftId || !subject) return null;
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  return { businessId, shiftId, subject, exp: expiresAt };
}
function payloadParts(token) {
  const encoded = token.split(".")[0];
  if (!encoded) return [];
  try {
    const parts = Buffer.from(encoded, "base64url").toString("utf8").split("|");
    return parts.length === 4 ? parts : [];
  } catch {
    return [];
  }
}
function sign$1(secret, input) {
  return crypto.createHmac("sha256", secret).update(input).digest("base64url").slice(0, 22);
}
async function readText(file) {
  try {
    return await promises.readFile(file, "utf8");
  } catch {
    return null;
  }
}
async function present(file) {
  try {
    await promises.access(file);
    return true;
  } catch {
    return false;
  }
}
async function stage(file, text2) {
  await promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const handle = await promises.open(tmp, "w");
  try {
    await handle.writeFile(text2);
    await handle.sync();
  } finally {
    await handle.close();
  }
  return tmp;
}
function fileStorage(file) {
  const previous = `${file}.bak`;
  const older = `${file}.bak2`;
  return {
    readMain: () => readText(file),
    readBackup: (which) => readText(which === 1 ? previous : older),
    async exists() {
      for (const candidate of [file, previous, older]) if (await present(candidate)) return true;
      return false;
    },
    async save(json2) {
      const tmp = await stage(file, json2);
      try {
        if (await present(previous)) await promises.rename(previous, older);
        if (await present(file)) await promises.rename(file, previous);
        await promises.rename(tmp, file);
      } catch (err) {
        await promises.rm(tmp, { force: true });
        throw err;
      }
    },
    async setAside() {
      try {
        await promises.rename(file, `${file}.corrupt`);
      } catch {
      }
    },
    async restore(text2) {
      const tmp = await stage(file, text2);
      await promises.rename(tmp, file);
    }
  };
}
function kvStorage(baseUrl, token) {
  const MAIN = "salo:board";
  const PREVIOUS = "salo:board.bak";
  const OLDER = "salo:board.bak2";
  const CORRUPT = "salo:board.corrupt";
  const base = baseUrl.replace(/\/+$/, "");
  async function send(command, key, value) {
    const res = await fetch(`${base}/${command}/${encodeURIComponent(key)}`, {
      method: value === void 0 ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: value
    });
    if (!res.ok) throw new Error(`The board store answered ${res.status}.`);
    const body = await res.json();
    if (body.error) throw new Error(body.error);
    return body.result ?? null;
  }
  const read = async (key) => {
    const value = await send("get", key);
    return typeof value === "string" ? value : null;
  };
  const write = (key, value) => send("set", key, value);
  return {
    readMain: () => read(MAIN),
    readBackup: (which) => read(which === 1 ? PREVIOUS : OLDER),
    async exists() {
      for (const key of [MAIN, PREVIOUS, OLDER]) if (await read(key) !== null) return true;
      return false;
    },
    async save(json2) {
      const main = await read(MAIN);
      const previous = await read(PREVIOUS);
      if (previous !== null) await write(OLDER, previous);
      if (main !== null) await write(PREVIOUS, main);
      await write(MAIN, json2);
    },
    async setAside() {
      const main = await read(MAIN);
      if (main !== null) await write(CORRUPT, main);
    },
    async restore(text2) {
      await write(MAIN, text2);
    }
  };
}
const DATA_DIR = path.resolve(process.cwd(), "data");
const FILE = process.env.SALO_DATA_FILE ? path.resolve(process.env.SALO_DATA_FILE) : path.join(DATA_DIR, "db.json");
class MissingBoardStorage extends Error {
  constructor() {
    super(
      "This deployment has no durable board storage: connect an Upstash Redis database to the project, set KV_REST_API_URL and KV_REST_API_TOKEN, then redeploy. Salo stopped here instead of keeping the board in a file that the next cold start would replace with demo data."
    );
    this.name = "MissingBoardStorage";
  }
}
function resolveStorage(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return kvStorage(url, token);
  if (env.VERCEL && env.VERCEL_ENV !== "development") throw new MissingBoardStorage();
  return fileStorage(FILE);
}
function uid() {
  return crypto.randomUUID();
}
function isoAt(date, hours, minutes) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, hours, minutes, 0, 0).toISOString();
}
function shiftDate(offsetDays) {
  const d = /* @__PURE__ */ new Date();
  d.setDate(d.getDate() + offsetDays);
  return dateKey(d);
}
function newStore(business) {
  return {
    business,
    secret: crypto.randomBytes(24).toString("hex"),
    staff: [],
    shifts: [],
    offers: [],
    holidays: [...DEFAULT_HOLIDAYS]
  };
}
function emptyDb() {
  return { businesses: [], activeBusinessId: null, rulesVersion: RULES_VERSION };
}
function demoDb() {
  const business = {
    id: uid(),
    name: "Nena’s Carinderia",
    type: "food",
    headcount: 7,
    region: "R6",
    minWageCentavos: null,
    cutoffDays: 15,
    restDay: 0,
    honorExemptPremiums: false,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const store = newStore(business);
  const people = [
    { name: "Ana Reyes", mobile: "09171234567", dailyRateCentavos: 52e3, restDay: 1, roles: ["Barista", "Closing"], unavailableWeekdays: [3], monthsAgo: 22 },
    { name: "Jayson Cruz", mobile: "09181234567", dailyRateCentavos: 5e4, restDay: 4, roles: ["Closing", "Cashier"], unavailableWeekdays: [], monthsAgo: 14 },
    { name: "Liza Mendoza", mobile: "09191234567", dailyRateCentavos: 48e3, restDay: 0, roles: ["Cashier"], unavailableWeekdays: [], monthsAgo: 1 },
    { name: "Marlon Santos", mobile: "09201234567", dailyRateCentavos: 52e3, restDay: 2, roles: ["Barista"], unavailableWeekdays: [5], monthsAgo: 9 },
    { name: "Grace Lim", mobile: "09211234567", dailyRateCentavos: 5e4, restDay: 3, roles: ["Cashier", "Barista"], unavailableWeekdays: [], monthsAgo: 18 },
    { name: "Ruel Bautista", mobile: "09221234567", dailyRateCentavos: 48e3, restDay: 5, roles: ["Closing"], unavailableWeekdays: [], monthsAgo: 6 },
    { name: "Jomar Diaz", mobile: "09231234567", dailyRateCentavos: 5e4, restDay: 3, roles: ["Barista", "Cashier"], unavailableWeekdays: [], monthsAgo: 3 }
  ];
  store.staff = people.map((p) => {
    const hired = /* @__PURE__ */ new Date();
    hired.setMonth(hired.getMonth() - p.monthsAgo);
    return {
      id: uid(),
      name: p.name,
      mobile: p.mobile,
      dailyRateCentavos: p.dailyRateCentavos,
      restDay: p.restDay,
      roles: p.roles,
      unavailableWeekdays: p.unavailableWeekdays,
      active: true,
      hiredAt: hired.toISOString()
    };
  });
  const seedShift = (offset, start, end, role, winner, decline, fillMinutes) => {
    const date = shiftDate(offset);
    const staff = store.staff.find((s) => s.name === winner);
    const other = store.staff.find((s) => s.name === decline);
    const input = {
      date,
      start,
      end,
      dailyRateCentavos: staff.dailyRateCentavos,
      restDay: staff.restDay,
      holidays: holidayMap(store.holidays),
      profile: { type: business.type, headcount: business.headcount, honorExemptPremiums: business.honorExemptPremiums }
    };
    const priced = computeWithPolicy(input);
    const shift = {
      id: uid(),
      date,
      start,
      end,
      role,
      slots: 1,
      note: "",
      status: "confirmed",
      costCentavos: priced.payable.totalCentavos,
      costIfHonoredCentavos: priced.ifHonored.totalCentavos,
      rateBasisCentavos: staff.dailyRateCentavos,
      breakdown: priced.payable,
      createdAt: isoAt(date, 5, 52),
      filledBy: staff.id,
      filledAt: new Date(new Date(isoAt(date, 5, 52)).getTime() + fillMinutes * 6e4).toISOString(),
      confirmedAt: new Date(new Date(isoAt(date, 5, 52)).getTime() + (fillMinutes + 2) * 6e4).toISOString(),
      closedAt: null,
      shareToken: ""
    };
    shift.shareToken = makeToken(store.secret, business.id, shift.id, "group");
    store.shifts.push(shift);
    const mkOffer = (s, rank, response) => {
      const offer = {
        id: uid(),
        shiftId: shift.id,
        staffId: s.id,
        rank,
        sentAt: shift.createdAt,
        respondedAt: new Date(new Date(shift.createdAt).getTime() + (response === "yes" ? fillMinutes : 4) * 6e4).toISOString(),
        response,
        confirmedAt: response === "yes" ? shift.confirmedAt : null,
        token: ""
      };
      offer.token = makeToken(store.secret, business.id, shift.id, s.id);
      return offer;
    };
    const yesOffer = mkOffer(staff, 1, "yes");
    const noOffer = mkOffer(other, 2, "no");
    store.offers.push(yesOffer, noOffer);
  };
  seedShift(-7, "07:00", "15:00", "Barista", "Ana Reyes", "Jayson Cruz", 6);
  seedShift(-5, "14:00", "22:00", "Cashier", "Jayson Cruz", "Liza Mendoza", 11);
  seedShift(-4, "14:00", "22:00", "Closing", "Jayson Cruz", "Grace Lim", 9);
  seedShift(-3, "06:00", "14:00", "Barista", "Ana Reyes", "Marlon Santos", 14);
  return { businesses: [store], activeBusinessId: business.id, rulesVersion: RULES_VERSION };
}
function normalizeStore(raw) {
  const b = raw.business;
  return {
    business: {
      id: b.id,
      name: b.name,
      type: b.type,
      headcount: b.headcount,
      region: b.region,
      minWageCentavos: b.minWageCentavos ?? null,
      cutoffDays: b.cutoffDays ?? 15,
      restDay: b.restDay ?? null,
      honorExemptPremiums: b.honorExemptPremiums ?? false,
      createdAt: b.createdAt
    },
    secret: raw.secret,
    staff: raw.staff ?? [],
    holidays: raw.holidays ?? [...DEFAULT_HOLIDAYS],
    shifts: raw.shifts ?? [],
    offers: (raw.offers ?? []).map((o) => ({
      id: o.id,
      shiftId: o.shiftId,
      staffId: o.staffId,
      rank: o.rank,
      sentAt: o.sentAt,
      respondedAt: o.respondedAt,
      response: o.response,
      confirmedAt: o.confirmedAt,
      token: o.token,
      staffName: o.staffName
    }))
  };
}
function upgradeTokens(store) {
  const { secret } = store;
  const { id: businessId } = store.business;
  for (const shift of store.shifts) {
    if (readToken(secret, shift.shareToken)?.subject !== "group") {
      shift.shareToken = makeToken(secret, businessId, shift.id, "group");
    }
  }
  for (const offer of store.offers) {
    if (readToken(secret, offer.token)?.subject !== offer.staffId) {
      offer.token = makeToken(secret, businessId, offer.shiftId, offer.staffId);
    }
  }
  return store;
}
function migrate(raw) {
  if (Array.isArray(raw.businesses)) {
    return {
      businesses: raw.businesses.map((store) => upgradeTokens(normalizeStore(store))),
      activeBusinessId: raw.activeBusinessId ?? null,
      rulesVersion: raw.rulesVersion ?? RULES_VERSION,
      owner: raw.owner,
      sessionSecret: raw.sessionSecret
    };
  }
  if (!raw.business) return emptyDb();
  return {
    businesses: [
      upgradeTokens(normalizeStore({
        business: raw.business,
        secret: raw.secret ?? crypto.randomBytes(24).toString("hex"),
        staff: raw.staff ?? [],
        shifts: raw.shifts ?? [],
        offers: raw.offers ?? [],
        holidays: raw.holidays ?? [...DEFAULT_HOLIDAYS]
      }))
    ],
    activeBusinessId: raw.business.id,
    rulesVersion: raw.rulesVersion ?? RULES_VERSION,
    owner: raw.owner,
    sessionSecret: raw.sessionSecret
  };
}
function parseBoard(text2) {
  if (text2 === null) return null;
  try {
    const raw = JSON.parse(text2);
    return { db: migrate(raw), raw, text: text2 };
  } catch {
    return null;
  }
}
async function loadDb() {
  const storage = resolveStorage();
  const board = parseBoard(await storage.readMain());
  if (board) {
    if (JSON.stringify(board.db) !== JSON.stringify(board.raw)) await saveDb(board.db);
    return board.db;
  }
  for (const which of [1, 2]) {
    const rescued = parseBoard(await storage.readBackup(which));
    if (!rescued) continue;
    const name = which === 1 ? "the previous board" : "the board before that";
    console.error(`[salo] the saved board was unreadable; restored ${name}.`);
    await storage.setAside();
    await storage.restore(rescued.text);
    return rescued.db;
  }
  console.error("[salo] no readable board or backup; starting fresh.");
  const db2 = demoDb();
  await saveDb(db2);
  return db2;
}
async function saveDb(db2) {
  await resolveStorage().save(JSON.stringify(db2, null, 2));
}
async function resetDb(previous) {
  const db2 = demoDb();
  db2.owner = previous?.owner;
  db2.sessionSecret = previous?.sessionSecret;
  await saveDb(db2);
  return db2;
}
function addHolidayToDb(store, holiday) {
  store.holidays = store.holidays.filter((h) => h.date !== holiday.date);
  store.holidays.push(holiday);
  store.holidays.sort((a, b) => a.date.localeCompare(b.date));
}
function removeHolidayFromDb(store, date) {
  store.holidays = store.holidays.filter((h) => h.date !== date);
}
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
const SESSION_COOKIE = "salo_owner";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
const KEY_LENGTH = 64;
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { salt, hash: crypto.scryptSync(password, salt, KEY_LENGTH).toString("hex") };
}
function verifyPassword(owner, password) {
  if (!owner?.salt || !owner.hash) return false;
  const expected = Buffer.from(owner.hash, "hex");
  if (!expected.length) return false;
  let given;
  try {
    given = crypto.scryptSync(password, owner.salt, expected.length);
  } catch {
    return false;
  }
  return crypto.timingSafeEqual(expected, given);
}
function sign(secret, expiresAt) {
  return crypto.createHmac("sha256", secret).update(`owner|${expiresAt}`).digest("hex");
}
function issueSession(secret, now = Date.now()) {
  const expiresAt = now + SESSION_TTL_MS;
  return `${expiresAt}.${sign(secret, expiresAt)}`;
}
function sessionValid(secret, value, now = Date.now()) {
  if (!secret || !value) return false;
  const dot = value.indexOf(".");
  if (dot < 1) return false;
  const expiresAt = Number(value.slice(0, dot));
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  const expected = Buffer.from(sign(secret, expiresAt), "hex");
  const given = Buffer.from(value.slice(dot + 1), "hex");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
function readCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}
function sessionCookie(value, secure) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1e3)}${secure ? "; Secure" : ""}`;
}
function clearSessionCookie(secure) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}
function oldLogs(shifts, days, today = /* @__PURE__ */ new Date()) {
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - days);
  const key = dateKey(cutoff);
  return shifts.filter((s) => s.date < key && s.status !== "offered");
}
function normalizeMobile(raw) {
  const digits = raw.replace(/\D/g, "");
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  if (/^9\d{9}$/.test(digits)) return `0${digits}`;
  return null;
}
function parseDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(date, days) {
  const d = parseDate(date);
  d.setDate(d.getDate() + days);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
const copy = {
  "app.tagline": "Who will cover?",
  "nav.home": "Today",
  "nav.staff": "Staff",
  "nav.log": "Log",
  "nav.settings": "Settings",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.add": "Add",
  "common.edit": "Edit",
  "common.delete": "Delete",
  "common.deleted": "Deleted.",
  "common.back": "Back",
  "common.close": "Close",
  "common.copy": "Copy",
  "common.copied": "Copied",
  "common.loading": "One moment…",
  "common.all": "All",
  "common.today": "Today",
  "common.optional": "optional",
  "common.error": "Something went wrong. Try again.",
  "common.tooMany": "Too many tries just now. Try again in a few seconds.",
  "common.badLink": "Can’t open this link",
  "g.neededOne": "One more person needed",
  "g.neededMany": "{count} more people needed",
  "common.saved": "Saved.",
  "common.minutes": "minutes",
  "status.draft": "Draft",
  "status.offered": "Open",
  "status.filled": "Covered",
  "status.confirmed": "Confirmed",
  "status.expired": "Expired",
  "status.closed": "Closed",
  "home.newShift": "Post a shift",
  "home.newShiftSub": "Someone called in sick? Find cover.",
  "home.recent": "Shifts",
  "home.noShifts": "No shifts yet. Start with one opening.",
  "home.staffCount": "{n} staff",
  "home.setupFirst": "Set up Salo",
  "home.setupFirstSub": "A few questions, then you can post an opening.",
  "home.weekCovered": "{n} covered this week",
  "home.median": "median {n}",
  "setup.title": "Set up",
  "setup.sub": "Three minutes. This is not payroll.",
  "setup.newTitle": "Add a business",
  "setup.newSub": "Each business keeps its own staff, shifts and holidays.",
  "setup.nameRequired": "Business name is required.",
  "setup.name": "Business name",
  "setup.type": "Business type",
  "setup.type.retail_service": "Retail / Service",
  "setup.type.food": "Food & Beverage",
  "setup.type.other": "Other",
  "setup.headcount": "How many people work for you regularly?",
  "setup.headcountNote": "We use this for the right holiday and night-pay rules. This is not payroll.",
  "setup.region": "Region (for the wage reference)",
  "setup.cutoff": "Cutoff",
  "setup.restDay": "Usual rest day",
  "setup.minWage": "Your region’s minimum wage (optional)",
  "setup.minWageNote": "Reference only. Verify against the NWPC wage order.",
  "setup.gate": "What is required for you",
  "setup.save": "Save business",
  "gate.holiday": "Holiday pay",
  "gate.nsd": "Night shift differential",
  "gate.sild": "Service incentive leave",
  "gate.required": "Required for you",
  "gate.exempt": "Not required for you",
  "gate.optionalNote": "You may still pay it. Your call — we will not hide it from you.",
  "gate.explainer": "Based on Labor Code Art. 94(a) and the Omnibus Rules Book III: retail/service shops under 10 workers are exempt from holiday pay, and NSD applies above 5. Not legal advice.",
  "staff.title": "Your staff",
  "staff.sub": "Name, number, daily rate. That is all we need.",
  "staff.add": "Add a person",
  "staff.name": "Name",
  "staff.mobile": "Mobile",
  "staff.rate": "Daily rate",
  "staff.restDay": "Rest day",
  "staff.restNone": "None / not regular",
  "staff.roles": "Roles",
  "staff.unavailable": "Not available on",
  "staff.none": "No staff yet. Add your first person.",
  "staff.invite": "Invite the group",
  "staff.inviteNote": "Share the link in your Viber or Messenger group. Every opening has its own link.",
  "staff.deleteConfirm": "Delete {name}?",
  "staff.inactive": "Inactive",
  "staff.deactivate": "Mark as inactive",
  "staff.reactivate": "Bring back",
  "staff.reactivated": "Back on the team — send a shift's links to offer it to them.",
  "staff.deactivateConfirm": "Mark {name} as inactive? Their answers on open shifts will be withdrawn.",
  "staff.rateHint": "Example: 520",
  "staff.mobileInvalid": "Need a valid PH mobile: 09xx xxx xxxx",
  "staff.nameRequired": "Name is required.",
  "staff.rateRequired": "Daily rate is required.",
  "shift.title": "Post an opening",
  "shift.sub": "One shift only. No need to plan the whole week.",
  "shift.date": "Date",
  "shift.start": "Start",
  "shift.end": "End",
  "shift.role": "Role",
  "shift.slots": "People needed",
  "shift.note": "Note",
  "shift.notePlaceholder": "must know barista work",
  "shift.basePay": "Base pay",
  "shift.basePayNote": "median daily rate of your staff",
  "shift.night": "night",
  "shift.ot": "OT",
  "shift.total": "your cost",
  "shift.costIfHonored": "If you honour every premium: {amount}",
  "shift.overnight": "Crosses midnight",
  "shift.ask": "Who to ask?",
  "shift.gateNote": "Holiday pay is not required for you (Art. 94) — but you may still pay it. Your call.",
  "shift.wageWarn": "{rate} — below the {min} minimum in {region}. Reference only, not payroll.",
  "shift.invalidTime": "End must be after start, or the shift must cross midnight.",
  "shift.needBusiness": "Finish setup first.",
  "shift.internalOnly": "Saved. No links shared yet.",
  "shift.deleteConfirm": "Delete {role} on {date}? Links already shared stop working.",
  "shift.deleteConfirmClosed": "Delete {role} on {date}? This shift is closed — its recorded hours, cost and worker leave your log too. This cannot be undone.",
  "shift.deleteAria": "Delete {role} shift",
  "ask.title": "Who to ask?",
  "ask.sub": "Up to 5 people, ranked. Share the links with your group.",
  "ask.reason.available": "Available",
  "ask.reason.restDay": "Their rest day",
  "ask.reason.fairness": "{n} shifts this week",
  "ask.reason.role": "Knows {role}",
  "ask.reason.shortRest": "Under 8h rest",
  "ask.reason.newHire": "New hire",
  "ask.sendLinks": "Create share links",
  "ask.sharedNote": "Links are made in your browser. Copy them into your group chat.",
  "ask.noCandidates": "Nobody is available that day. Check rest days in “Your staff”.",
  "ask.groupLink": "Group link",
  "live.title": "Who has answered?",
  "live.waiting": "waiting",
  "live.yes": "can do it",
  "live.no": "not available",
  "live.confirm": "Confirm {name}",
  "live.resend": "Send links again",
  "live.close": "Close",
  "live.closed": "Closed. New answers are turned off.",
  "live.expired": "The 45 minutes are up. You can still send the links again.",
  "live.expiresIn": "Expires in {n} min",
  "live.filledBy": "{name} is covering",
  "live.filledByMany": "{name} are covering",
  "live.confirmed": "{name} is confirmed.",
  "live.confirmedMany": "{name} are confirmed.",
  "live.nobody": "Nobody has answered yet.",
  "live.tooLate": "Came too late",
  "live.repriced": "Priced with today’s rules — the log keeps {was}.",
  "s5.hello": "A shift is open",
  "s5.earn": "your take-home",
  "s5.yes": "I can do it",
  "s5.no": "Not available",
  "s5.tapNote": "Answering? Just tap. You pay nothing.",
  "s5.thanksYes": "Thanks, {name}! It is reserved for you.",
  "s5.thanksNo": "Thanks for answering. Noted.",
  "s5.late": "{name} got there first — thanks anyway!",
  "s5.lateSub": "This shift is closed. Nobody forgot you, someone was just faster.",
  "s5.closed": "This shift is closed.",
  "s5.closedSub": "Nothing else to do. Thanks!",
  "s5.confirmed": "You are confirmed",
  "s5.consent": "We use your name and number only for this shift (RA 10173). You can ask the owner to delete your data.",
  "s5.noLogin": "No password. This one link is yours.",
  "s5.pending": "Waiting for the owner to confirm.",
  "g.title": "A shift is open",
  "g.who": "Who are you?",
  "g.pick": "Pick your name",
  "g.note": "One tap. No password, nothing to pay.",
  "g.filled": "{name} is covering it. Thanks to everyone who answered!",
  "g.filledMany": "{name} are covering it. Thanks to everyone who answered!",
  "g.closed": "This shift is closed.",
  "log.title": "Log",
  "log.week": "This week",
  "log.covered": "Covered",
  "log.median": "Median fill time",
  "log.cost": "Shift cost",
  "log.fairness": "Fairness",
  "log.fairnessLine": "{name} covers {role} most — {count} of {total}",
  "log.fairnessNone": "Not enough data for the fairness counter yet.",
  "log.export": "Download CSV",
  "log.none": "No shifts this week yet.",
  "log.unfilled": "{n} unfilled",
  "log.recent": "Recent shifts",
  "log.clear": "Delete old logs",
  "log.clearHint": "Removes finished shifts and drafts you never sent, once they are older than the age you pick. Shifts with links out are kept.",
  "log.clear30": "Older than 30 days",
  "log.clear60": "Older than 60 days",
  "log.clearPreview": "Shifts to be deleted ({n}):",
  "log.cleared": "Deleted {n} old shifts.",
  "log.clearedNone": "Nothing that old to delete.",
  "login.title": "Owner sign in",
  "login.sub": "The board is yours. Staff links still open without a password.",
  "login.setupTitle": "Create the owner password",
  "login.setupSub": "One password keeps the board yours. Staff and group links never ask for it.",
  "login.password": "Password",
  "login.confirm": "Password again",
  "login.signIn": "Sign in",
  "login.create": "Save password",
  "login.mismatch": "The two passwords do not match.",
  "login.tooShort": "At least 8 characters.",
  "set.title": "Settings",
  "set.business": "Business",
  "set.otherBusinesses": "Other businesses",
  "biz.new": "New business",
  "biz.switch": "Business",
  "biz.switchTo": "Switch",
  "biz.delete": "Delete this business",
  "biz.deleteConfirm": "Delete {name}? Its staff, shifts and links go with it. This cannot be undone.",
  "biz.deleteWait": "Delete in {n}s",
  "biz.deleteNow": "Delete permanently",
  "set.owner": "Owner password",
  "set.ownerNote": "Only you sign in. Staff and group links stay password-free.",
  "set.current": "Current password",
  "set.newPassword": "New password",
  "set.change": "Change password",
  "set.changed": "Password changed.",
  "set.signOut": "Sign out",
  "set.honor": "Pay exempt premiums anyway",
  "set.honorNote": "Even when the law exempts you, you can choose to pay. We will not decide for you.",
  "set.holidays": "Holidays",
  "set.holidayNone": "No {year} holidays yet — add this year’s proclamations below.",
  "set.holidayAdd": "Add a holiday",
  "set.holidayAdded": "Holiday added: {name}.",
  "set.holidayName": "Name",
  "set.kind.regular": "Regular holiday",
  "set.kind.special": "Special non-working",
  "set.kind.double_regular": "Double (regular)",
  "set.kind.double_special": "Double (special)",
  "set.disclaimer": "Salo is not payroll and not legal advice. Wage orders and proclamations change yearly; verify with DOLE/NWPC.",
  "set.rules": "Rules version",
  "set.reset": "Reset demo data",
  "set.resetConfirm": "Delete everything and start over? This cannot be undone.",
  "set.danger": "Danger"
};
function t(key, vars) {
  const text2 = copy[key] ?? key;
  return text2;
}
const EXPIRY_MINUTES = 45;
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function publicBase() {
  if (process.env.SALO_PUBLIC_URL) return process.env.SALO_PUBLIC_URL.replace(/\/+$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const parsed = Number(process.env.PORT);
  const port = String(Number.isFinite(parsed) && parsed > 0 ? parsed : 8787);
  const hasDist = fs.existsSync(path.resolve(process.cwd(), "dist", "index.html"));
  return hasDist ? `http://localhost:${port}` : `http://localhost:${process.env.WEB_PORT || "5173"}`;
}
class NotFound extends Error {
}
function requireShift(db2, id) {
  const shift = db2.shifts.find((s) => s.id === id);
  if (!shift) throw new NotFound("Shift not found.");
  return shift;
}
function requireStaff(db2, id) {
  const staff = db2.staff.find((s) => s.id === id);
  if (!staff) throw new NotFound("Person not found.");
  return staff;
}
function requireActiveStaff(db2, id) {
  const staff = requireStaff(db2, id);
  if (!staff.active) throw new Error("That person is no longer on the team.");
  return staff;
}
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
function rateBasisCentavos(db2) {
  const rates = db2.staff.filter((s) => s.active).map((s) => s.dailyRateCentavos);
  return median(rates) ?? 5e4;
}
const BUSINESS_TYPES = ["retail_service", "food", "other"];
function wholeNumber(value, min, max, message) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(message);
  return Math.min(max, Math.max(min, Math.round(n)));
}
function readableText(raw, max) {
  if (raw.includes("�")) throw new Error("That text has broken characters. Retype it.");
  return raw.slice(0, max);
}
function weekdayOrNull(value, message) {
  if (value === null || value === void 0) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 6) throw new Error(message);
  return n;
}
function textList(value, max) {
  if (value === void 0 || value === null) return [];
  if (!Array.isArray(value)) throw new Error("That list is malformed.");
  return value.map((item) => readableText(String(item).trim(), 24)).filter(Boolean).slice(0, max);
}
function weekdayList(value, message) {
  if (value === void 0 || value === null) return [];
  if (!Array.isArray(value)) throw new Error(message);
  const days = value.map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error(message);
  return [...new Set(days)];
}
function priceFor(db2, when, dailyRateCentavos, restDay) {
  const business = db2.business;
  return computeWithPolicy({
    date: when.date,
    start: when.start,
    end: when.end,
    dailyRateCentavos,
    restDay,
    holidays: holidayMap(db2.holidays),
    profile: {
      type: business.type,
      headcount: business.headcount,
      honorExemptPremiums: business.honorExemptPremiums
    }
  });
}
function toDateTime(date, time) {
  const d = parseDate(date);
  const [h, m] = time.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}
function shiftEnd(shift) {
  const start = toDateTime(shift.date, shift.start);
  const end = toDateTime(shift.date, shift.end);
  if (end.getTime() <= start.getTime()) end.setDate(end.getDate() + 1);
  return end;
}
function mondayOf(date) {
  const d = parseDate(date);
  const diff = d.getDay() === 0 ? -6 : 1 - d.getDay();
  d.setDate(d.getDate() + diff);
  return dateKey(d);
}
function weekRange(date) {
  const start = mondayOf(date);
  return { start, end: addDays(start, 6) };
}
function weekShiftsFor(db2, staffId, date) {
  const { start, end } = weekRange(date);
  return db2.shifts.filter(
    (s) => s.filledBy === staffId && (s.status === "filled" || s.status === "confirmed" || s.status === "closed") && s.date >= start && s.date <= end
  ).length;
}
function rankCandidates(db2, shift) {
  const day = parseDate(shift.date).getDay();
  const shiftStart = toDateTime(shift.date, shift.start);
  const available = db2.staff.filter((s) => s.active && !s.unavailableWeekdays.includes(day));
  const scored = available.map((staff) => {
    let score = 100;
    const reasons = [{ key: "ask.reason.available" }];
    if (staff.restDay === day) {
      score -= 30;
      reasons.push({ key: "ask.reason.restDay" });
    }
    const weekShifts = weekShiftsFor(db2, staff.id, shift.date);
    score -= weekShifts * 6;
    if (weekShifts >= 4) reasons.push({ key: "ask.reason.fairness", vars: { n: weekShifts } });
    if (staff.roles.includes(shift.role)) {
      score += 15;
      reasons.push({ key: "ask.reason.role", vars: { role: shift.role } });
    }
    const lastEnd = db2.shifts.filter((s) => s.filledBy === staff.id && s.date < shift.date).map(shiftEnd).sort((a, b) => b.getTime() - a.getTime())[0];
    if (lastEnd && (shiftStart.getTime() - lastEnd.getTime()) / 36e5 < 8) {
      score -= 25;
      reasons.push({ key: "ask.reason.shortRest" });
    }
    const hiredDays = (Date.now() - new Date(staff.hiredAt).getTime()) / 864e5;
    if (hiredDays < 60) reasons.push({ key: "ask.reason.newHire" });
    return { staff, score, reasons, weekShifts };
  });
  scored.sort((a, b) => b.score - a.score || a.weekShifts - b.weekShifts || a.staff.name.localeCompare(b.staff.name));
  return scored.slice(0, 5).map((row) => ({
    staffId: row.staff.id,
    name: row.staff.name,
    dailyRateCentavos: row.staff.dailyRateCentavos,
    reasons: row.reasons,
    score: row.score,
    weekShifts: row.weekShifts
  }));
}
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
function isRealDate(value) {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function isRealTime(value) {
  return TIME_RE.test(value);
}
function createShift(db2, input) {
  const business = db2.business;
  if (!isRealDate(input.date)) throw new Error("A valid date is required.");
  if (!isRealTime(input.start) || !isRealTime(input.end)) throw new Error("A valid time is required.");
  const rate = rateBasisCentavos(db2);
  const priced = priceFor(db2, input, rate, business.restDay);
  const shift = {
    id: uid(),
    date: input.date,
    start: input.start,
    end: input.end,
    role: readableText((input.role ?? "").trim(), 40) || "Staff",
    slots: Number.isFinite(input.slots) ? Math.max(1, Math.min(5, Math.round(input.slots))) : 1,
    note: readableText(input.note ?? "", 160),
    status: "draft",
    costCentavos: 0,
    costIfHonoredCentavos: 0,
    rateBasisCentavos: rate,
    breakdown: priced.payable,
    createdAt: nowIso(),
    filledBy: null,
    filledAt: null,
    confirmedAt: null,
    closedAt: null,
    shareToken: ""
  };
  shift.shareToken = makeToken(db2.secret, db2.business.id, shift.id, "group");
  db2.shifts.push(shift);
  priceForSlots(db2, shift);
  return shiftDetail(db2, shift.id);
}
function expireStale(db2) {
  const cutoff = Date.now() - EXPIRY_MINUTES * 6e4;
  for (const shift of db2.shifts) {
    if (shift.status === "offered" && new Date(shift.createdAt).getTime() < cutoff) {
      shift.status = "expired";
    }
  }
}
function coveringOffers(db2, shift) {
  return db2.offers.filter((o) => o.shiftId === shift.id && o.response === "yes").sort((a, b) => (a.respondedAt ?? "").localeCompare(b.respondedAt ?? "") || a.rank - b.rank).slice(0, shift.slots);
}
function filledNames(db2, shift) {
  return coveringOffers(db2, shift).map((o) => db2.staff.find((s) => s.id === o.staffId)?.name ?? o.staffName).filter((name) => Boolean(name));
}
function winnerName(db2, shift) {
  const names = filledNames(db2, shift);
  if (!names.length) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function yesCount(db2, shiftId) {
  return db2.offers.filter((o) => o.shiftId === shiftId && o.response === "yes").length;
}
const ANSWERED = ["filled", "confirmed"];
function refreshShifts(db2) {
  for (const store of db2.businesses) {
    const touched = /* @__PURE__ */ new Set();
    for (const staff of store.staff.filter((s) => !s.active)) {
      for (const id of withdrawAnswers(store, staff.id)) touched.add(id);
    }
    resyncShifts(store, touched);
    for (const shift of store.shifts) {
      if (touched.has(shift.id) || shift.status === "closed") continue;
      const answered = ANSWERED.includes(shift.status);
      if (!answered) priceForSlots(store, shift);
      syncStatus(store, shift);
      if (answered && !ANSWERED.includes(shift.status)) priceForSlots(store, shift);
    }
  }
}
function slotTotals(db2, shift) {
  const winners = coveringOffers(db2, shift);
  let cost = 0;
  let honored = 0;
  let breakdown = null;
  for (const offer of winners) {
    const staff = db2.staff.find((s) => s.id === offer.staffId);
    if (!staff) continue;
    const priced = priceFor(db2, shift, staff.dailyRateCentavos, staff.restDay);
    cost += priced.payable.totalCentavos;
    honored += priced.ifHonored.totalCentavos;
    breakdown = breakdown ?? priced.payable;
  }
  for (let slot = winners.length; slot < shift.slots; slot += 1) {
    const priced = priceFor(db2, shift, shift.rateBasisCentavos, db2.business.restDay);
    cost += priced.payable.totalCentavos;
    honored += priced.ifHonored.totalCentavos;
    breakdown = breakdown ?? priced.payable;
  }
  return { cost, honored, breakdown };
}
function priceForSlots(db2, shift) {
  const { cost, honored, breakdown } = slotTotals(db2, shift);
  shift.costCentavos = cost;
  shift.costIfHonoredCentavos = honored;
  shift.breakdown = breakdown ?? shift.breakdown;
}
function syncStatus(db2, shift) {
  if (shift.status === "closed") return;
  const yes = yesCount(db2, shift.id);
  const confirmed = db2.offers.filter((o) => o.shiftId === shift.id && o.response === "yes" && o.confirmedAt).length;
  if (confirmed >= shift.slots) shift.status = "confirmed";
  else if (yes >= shift.slots) shift.status = "filled";
  else if (shift.status === "confirmed" || shift.status === "filled") {
    shift.status = "offered";
    shift.createdAt = nowIso();
  }
}
function shiftDetail(db2, id) {
  expireStale(db2);
  const shift = requireShift(db2, id);
  const covering = new Set(coveringOffers(db2, shift).map((o) => o.id));
  const offers = db2.offers.filter((o) => o.shiftId === shift.id).sort((a, b) => a.rank - b.rank).map((o) => {
    const staff = db2.staff.find((s) => s.id === o.staffId);
    return {
      ...o,
      staffName: staff?.name ?? o.staffName ?? "—",
      covering: covering.has(o.id)
    };
  });
  const perSlot = priceFor(db2, shift, shift.rateBasisCentavos, db2.business.restDay);
  const totals = slotTotals(db2, shift);
  const priced = {
    payable: { ...perSlot.payable, totalCentavos: totals.cost },
    ifHonored: { ...perSlot.ifHonored, totalCentavos: totals.honored }
  };
  return {
    shift,
    offers,
    rank: rankCandidates(db2, shift),
    groupLink: `${publicBase()}/#/g/${shift.shareToken}`,
    winnerName: winnerName(db2, shift),
    costPreview: priced
  };
}
function sendOffers(db2, shiftId, opts = {}) {
  const shift = requireShift(db2, shiftId);
  if (shift.status === "closed") throw new Error("This shift is closed.");
  const ranked = rankCandidates(db2, shift);
  if (!ranked.length) throw new Error("Nobody is available that day.");
  let sent = 0;
  for (const [index, candidate] of ranked.entries()) {
    const staff = requireStaff(db2, candidate.staffId);
    let offer = db2.offers.find((o) => o.shiftId === shift.id && o.staffId === staff.id);
    if (offer && opts.onlyPending && offer.response) continue;
    if (!offer) {
      offer = {
        id: uid(),
        shiftId: shift.id,
        staffId: staff.id,
        rank: index + 1,
        sentAt: null,
        respondedAt: null,
        response: null,
        confirmedAt: null,
        token: ""
      };
      offer.token = makeToken(db2.secret, db2.business.id, shift.id, staff.id);
      db2.offers.push(offer);
    }
    offer.rank = index + 1;
    offer.sentAt = offer.sentAt ?? nowIso();
    sent += 1;
  }
  if (shift.status === "draft" || shift.status === "expired") shift.status = "offered";
  shift.createdAt = nowIso();
  syncStatus(db2, shift);
  return { shift, sent };
}
function respond(db2, shiftId, staffId, response) {
  expireStale(db2);
  const shift = requireShift(db2, shiftId);
  const staff = requireActiveStaff(db2, staffId);
  if (shift.status === "closed" || shift.status === "expired") {
    return { outcome: "closed", winnerName: winnerName(db2, shift) };
  }
  let offer = db2.offers.find((o) => o.shiftId === shiftId && o.staffId === staffId);
  if (!offer) {
    offer = {
      id: uid(),
      shiftId,
      staffId,
      rank: 0,
      sentAt: null,
      respondedAt: null,
      response: null,
      confirmedAt: null,
      token: ""
    };
    offer.token = makeToken(db2.secret, db2.business.id, shiftId, staffId);
    db2.offers.push(offer);
  }
  if (offer.response) {
    if (offer.response === "no") return { outcome: "no", winnerName: null };
    const covering = coveringOffers(db2, shift).some((o) => o.id === offer.id);
    return covering ? { outcome: "yes", winnerName: staff.name } : { outcome: "late", winnerName: winnerName(db2, shift) };
  }
  offer.response = response;
  offer.respondedAt = nowIso();
  offer.sentAt = offer.sentAt ?? nowIso();
  if (response === "yes") {
    const othersYes = db2.offers.filter((o) => o.shiftId === shiftId && o.staffId !== staffId && o.response === "yes").length;
    if (othersYes >= shift.slots) {
      return { outcome: "late", winnerName: winnerName(db2, shift) };
    }
    if (!shift.filledBy) {
      shift.filledBy = staff.id;
      shift.filledAt = nowIso();
    }
    priceForSlots(db2, shift);
    syncStatus(db2, shift);
    return { outcome: "yes", winnerName: staff.name };
  }
  return { outcome: "no", winnerName: null };
}
function confirmOffer(db2, shiftId, offerId) {
  const shift = requireShift(db2, shiftId);
  const offer = db2.offers.find((o) => o.id === offerId && o.shiftId === shiftId);
  if (!offer) throw new NotFound("That answer was not found.");
  if (offer.response !== "yes") throw new Error("Someone has to accept before you can confirm.");
  if (!coveringOffers(db2, shift).some((o) => o.id === offer.id)) {
    throw new Error("That answer came after the shift was already covered.");
  }
  const staff = requireStaff(db2, offer.staffId);
  offer.confirmedAt = nowIso();
  shift.filledBy = shift.filledBy ?? staff.id;
  shift.filledAt = shift.filledAt ?? nowIso();
  priceForSlots(db2, shift);
  syncStatus(db2, shift);
  shift.confirmedAt = nowIso();
  return shiftDetail(db2, shift.id);
}
function deleteShift(db2, shiftId) {
  requireShift(db2, shiftId);
  db2.shifts = db2.shifts.filter((s) => s.id !== shiftId);
  db2.offers = db2.offers.filter((o) => o.shiftId !== shiftId);
}
function closeShift(db2, shiftId) {
  const shift = requireShift(db2, shiftId);
  shift.status = "closed";
  shift.closedAt = nowIso();
  return shiftDetail(db2, shiftId);
}
function storeForToken(db2, token) {
  const claimed = tokenBusinessId(token);
  const candidates = claimed ? db2.businesses.filter((b) => b.business.id === claimed) : db2.businesses;
  for (const store of candidates) {
    const payload = readToken(store.secret, token);
    if (payload && payload.businessId === store.business.id) return { store, payload };
  }
  throw new Error("This link is invalid or has expired.");
}
function staffViewByToken(db2, token) {
  const { store, payload } = storeForToken(db2, token);
  if (payload.subject === "group") throw new Error("This link is invalid or has expired.");
  expireStale(store);
  const shift = requireShift(store, payload.shiftId);
  const staff = requireActiveStaff(store, payload.subject);
  const offer = store.offers.find((o) => o.shiftId === shift.id && o.staffId === staff.id) ?? null;
  const business = store.business;
  const priced = priceFor(store, shift, staff.dailyRateCentavos, staff.restDay);
  const winner = winnerName(store, shift);
  const covering = Boolean(offer) && coveringOffers(store, shift).some((o) => o.id === offer.id);
  let outcome = "open";
  if (offer?.response === "yes") {
    outcome = covering ? "answered-yes" : "late";
  } else if (offer?.response === "no") {
    outcome = "answered-no";
  } else if (shift.status === "expired" || shift.status === "closed") {
    outcome = "closed";
  } else if (shift.status === "filled" || shift.status === "confirmed") {
    outcome = "late";
  }
  return {
    shift,
    staff: { id: staff.id, name: staff.name },
    offer: offer ? { id: offer.id, response: offer.response, respondedAt: offer.respondedAt } : null,
    outcome,
    winnerName: winner,
    takeHomeCentavos: priced.payable.totalCentavos,
    businessName: business.name,
    consent: t("s5.consent")
  };
}
function groupViewByToken(db2, token) {
  const { store, payload } = storeForToken(db2, token);
  if (payload.subject !== "group") throw new Error("This link is invalid or has expired.");
  expireStale(store);
  const shift = requireShift(store, payload.shiftId);
  const staff = store.staff.filter((s) => s.active).map((s) => ({
    id: s.id,
    name: s.name,
    responded: store.offers.find((o) => o.shiftId === shift.id && o.staffId === s.id)?.response ?? null
  }));
  const confirmed = store.offers.filter((o) => o.shiftId === shift.id && o.response === "yes" && o.confirmedAt).length;
  const yes = yesCount(store, shift.id);
  const full = confirmed >= shift.slots || yes >= shift.slots;
  const closed = shift.status === "closed" || shift.status === "expired";
  return {
    shift,
    staff,
    businessName: store.business.name,
    outcome: closed ? "closed" : full ? "filled" : "open",
    winnerName: winnerName(store, shift),
    needed: Math.max(0, shift.slots - yes),
    // "Your take-home" is one person's pay, not the whole shift's bill.
    takeHomeCentavos: priceFor(store, shift, shift.rateBasisCentavos, store.business.restDay).payable.totalCentavos
  };
}
function respondByToken(db2, token, response) {
  const { store, payload } = storeForToken(db2, token);
  if (payload.subject === "group") throw new Error("This link is invalid or has expired.");
  return respond(store, payload.shiftId, payload.subject, response);
}
function respondGroupByToken(db2, token, staffId, response) {
  const { store, payload } = storeForToken(db2, token);
  if (payload.subject !== "group") throw new Error("This link is invalid or has expired.");
  return respond(store, payload.shiftId, staffId, response);
}
function weekStats(db2, date) {
  const { start, end } = weekRange(date);
  const inWeek = db2.shifts.filter((s) => s.date >= start && s.date <= end);
  const covered = inWeek.filter((s) => s.status === "confirmed" || s.status === "filled" || s.status === "closed");
  const unfilled = inWeek.filter((s) => s.status === "expired").length;
  const fills = covered.filter((s) => s.filledAt).map((s) => (new Date(s.filledAt).getTime() - new Date(s.createdAt).getTime()) / 6e4).filter((m) => m >= 0);
  const perStaffRole = /* @__PURE__ */ new Map();
  for (const s of covered) {
    for (const offer of coveringOffers(db2, s)) {
      const key = `${offer.staffId}|${s.role}`;
      const row = perStaffRole.get(key) ?? { staffId: offer.staffId, role: s.role, count: 0 };
      row.count += 1;
      perStaffRole.set(key, row);
    }
  }
  const top = [...perStaffRole.values()].sort((a, b) => b.count - a.count)[0];
  const topName = top ? db2.staff.find((s) => s.id === top.staffId)?.name ?? null : null;
  return {
    covered: covered.length,
    unfilled,
    medianFillMinutes: median(fills),
    totalCostCentavos: covered.reduce((sum, s) => sum + s.costCentavos, 0),
    fairness: top && topName && top.count >= 2 ? { name: topName, role: top.role, count: top.count, total: covered.length } : null
  };
}
const EMPTY_STATS = {
  covered: 0,
  unfilled: 0,
  medianFillMinutes: null,
  totalCostCentavos: 0,
  fairness: null
};
function activeStore(db2) {
  const store = db2.businesses.find((b) => b.business.id === db2.activeBusinessId) ?? db2.businesses[0];
  if (!store) throw new Error("Finish setup first.");
  return store;
}
function state(db2) {
  const businesses = db2.businesses.map((b) => ({ id: b.business.id, name: b.business.name }));
  const store = db2.businesses.find((b) => b.business.id === db2.activeBusinessId) ?? db2.businesses[0];
  if (!store) {
    return {
      businesses,
      business: null,
      staff: [],
      shifts: [],
      holidays: [],
      stats: EMPTY_STATS,
      rulesVersion: db2.rulesVersion
    };
  }
  expireStale(store);
  const todayKey = dateKey(/* @__PURE__ */ new Date());
  const shifts = [...store.shifts].sort((a, b) => a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)).map((shift) => ({ ...shift, filledNames: filledNames(store, shift) }));
  return {
    businesses,
    business: store.business,
    staff: store.staff,
    shifts,
    holidays: store.holidays,
    stats: weekStats(store, todayKey),
    rulesVersion: db2.rulesVersion
  };
}
function createBusiness(db2, patch) {
  const name = (patch.name ?? "").trim();
  if (!name) throw new Error("A business name is required.");
  const business = {
    id: uid(),
    name: readableText(name, 80),
    type: "retail_service",
    headcount: 1,
    region: "NCR",
    minWageCentavos: null,
    cutoffDays: 15,
    restDay: null,
    honorExemptPremiums: false,
    createdAt: nowIso()
  };
  const store = newStore(business);
  updateBusiness(store, patch);
  db2.businesses.push(store);
  db2.activeBusinessId = business.id;
  return business;
}
function switchBusiness(db2, id) {
  if (!db2.businesses.some((b) => b.business.id === id)) throw new NotFound("Business not found.");
  db2.activeBusinessId = id;
}
function deleteBusiness(db2, id) {
  if (!db2.businesses.some((b) => b.business.id === id)) throw new NotFound("Business not found.");
  db2.businesses = db2.businesses.filter((b) => b.business.id !== id);
  if (db2.activeBusinessId === id) db2.activeBusinessId = db2.businesses[0]?.business.id ?? null;
}
function updateBusiness(db2, patch) {
  const business = db2.business;
  if (patch.name !== void 0 && patch.name.trim()) business.name = readableText(patch.name.trim(), 80);
  if (patch.type !== void 0) {
    if (!BUSINESS_TYPES.includes(patch.type)) throw new Error("Choose retail, food or other.");
    business.type = patch.type;
  }
  if (patch.headcount !== void 0) {
    business.headcount = wholeNumber(patch.headcount, 1, 500, "Headcount must be a number of people.");
  }
  if (patch.region !== void 0) {
    if (!regionByCode(patch.region)) throw new Error("Choose a region.");
    business.region = patch.region;
  }
  if (patch.minWageCentavos !== void 0) {
    if (patch.minWageCentavos === null) {
      business.minWageCentavos = null;
    } else if (typeof patch.minWageCentavos === "number" && Number.isFinite(patch.minWageCentavos) && patch.minWageCentavos >= 0) {
      business.minWageCentavos = Math.round(patch.minWageCentavos);
    } else {
      throw new Error("Minimum wage must be an amount in centavos.");
    }
  }
  if (patch.cutoffDays !== void 0) {
    if (patch.cutoffDays !== 15 && patch.cutoffDays !== 30) throw new Error("The cutoff is 15 or 30 days.");
    business.cutoffDays = patch.cutoffDays;
  }
  if (patch.restDay !== void 0) business.restDay = weekdayOrNull(patch.restDay, "Rest day must be a weekday.");
  if (patch.honorExemptPremiums !== void 0) {
    if (typeof patch.honorExemptPremiums !== "boolean") throw new Error("Honor exempt premiums must be true or false.");
    business.honorExemptPremiums = patch.honorExemptPremiums;
  }
  return business;
}
function addStaff(db2, input) {
  const name = (input.name ?? "").trim();
  if (!name) throw new Error("A name is required.");
  const mobile = normalizeMobile(input.mobile ?? "");
  if (!mobile) throw new Error("Needs a valid PH mobile: 09xx xxx xxxx");
  const staff = {
    id: uid(),
    name: readableText(name, 60),
    mobile,
    dailyRateCentavos: wholeNumber(input.dailyRateCentavos ?? 0, 0, 1e7, "Daily pay must be an amount in centavos."),
    restDay: weekdayOrNull(input.restDay, "Rest day must be a weekday."),
    roles: textList(input.roles, 6),
    unavailableWeekdays: weekdayList(input.unavailableWeekdays, "Unavailable days must be weekdays."),
    active: typeof input.active === "boolean" ? input.active : true,
    hiredAt: nowIso()
  };
  db2.staff.push(staff);
  return staff;
}
function updateStaff(db2, id, patch) {
  const staff = requireStaff(db2, id);
  if (patch.name !== void 0) {
    if (!patch.name.trim()) throw new Error("A name is required.");
    staff.name = readableText(patch.name.trim(), 60);
  }
  if (patch.mobile !== void 0) {
    const mobile = normalizeMobile(patch.mobile);
    if (!mobile) throw new Error("Needs a valid PH mobile: 09xx xxx xxxx");
    staff.mobile = mobile;
  }
  if (patch.dailyRateCentavos !== void 0) {
    staff.dailyRateCentavos = wholeNumber(patch.dailyRateCentavos, 0, 1e7, "Daily pay must be an amount in centavos.");
  }
  if (patch.restDay !== void 0) staff.restDay = weekdayOrNull(patch.restDay, "Rest day must be a weekday.");
  if (patch.roles !== void 0) staff.roles = textList(patch.roles, 6);
  if (patch.unavailableWeekdays !== void 0) {
    staff.unavailableWeekdays = weekdayList(patch.unavailableWeekdays, "Unavailable days must be weekdays.");
  }
  if (patch.active !== void 0) {
    if (typeof patch.active !== "boolean") throw new Error("Active must be true or false.");
    if (staff.active && !patch.active) resyncShifts(db2, withdrawAnswers(db2, staff.id));
    staff.active = patch.active;
  }
  return staff;
}
function withdrawAnswers(db2, staffId) {
  const touched = /* @__PURE__ */ new Set();
  db2.offers = db2.offers.filter((offer) => {
    const shift = db2.shifts.find((s) => s.id === offer.shiftId);
    if (offer.staffId !== staffId || shift?.status === "closed") return true;
    touched.add(offer.shiftId);
    return false;
  });
  return touched;
}
function resyncShifts(db2, touched) {
  for (const shift of db2.shifts) {
    if (!touched.has(shift.id)) continue;
    shift.filledBy = coveringOffers(db2, shift)[0]?.staffId ?? null;
    if (shift.status === "closed") continue;
    if (!shift.filledBy) shift.filledAt = null;
    if (!db2.offers.some((o) => o.shiftId === shift.id && o.confirmedAt)) shift.confirmedAt = null;
    priceForSlots(db2, shift);
    syncStatus(db2, shift);
  }
}
function deleteStaff(db2, id) {
  const name = db2.staff.find((s) => s.id === id)?.name;
  const closed = new Set(db2.shifts.filter((s) => s.status === "closed").map((s) => s.id));
  const touched = /* @__PURE__ */ new Set();
  db2.offers = db2.offers.filter((offer) => {
    if (offer.staffId !== id) return true;
    if (!closed.has(offer.shiftId)) {
      touched.add(offer.shiftId);
      return false;
    }
    offer.staffName = offer.staffName ?? name;
    return true;
  });
  db2.staff = db2.staff.filter((s) => s.id !== id);
  resyncShifts(db2, touched);
}
function csvCell(value) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
function csv(db2) {
  const rows = [["date", "start", "end", "role", "status", "filled_by", "cost_pesos", "hours", "note"]];
  const nameOf = new Map(db2.staff.map((p) => [p.id, p.name]));
  for (const offer of db2.offers) if (offer.staffName && !nameOf.has(offer.staffId)) nameOf.set(offer.staffId, offer.staffName);
  const taken = /* @__PURE__ */ new Map();
  for (const s of [...db2.shifts].sort((a, b) => b.date.localeCompare(a.date))) {
    const hours = s.breakdown?.hours ?? 0;
    rows.push([
      s.date,
      s.start,
      s.end,
      s.role,
      s.status,
      // Everyone covering it, as on the board rows, not just the first yes.
      filledNames(db2, s).join(", ") || nameOf.get(s.filledBy ?? "") || "",
      (s.costCentavos / 100).toFixed(2),
      String(hours),
      s.note
    ]);
    for (const offer of coveringOffers(db2, s)) {
      const row = taken.get(offer.staffId) ?? { shifts: 0, hours: 0 };
      row.shifts += 1;
      row.hours += hours;
      taken.set(offer.staffId, row);
    }
  }
  if (taken.size) {
    rows.push([]);
    rows.push(["staff", "shifts_taken", "hours_taken"]);
    for (const [id, row] of taken) {
      rows.push([nameOf.get(id) ?? "—", String(row.shifts), row.hours.toFixed(1)]);
    }
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}
function deleteOldLogs(db2, days) {
  if (days !== 30 && days !== 60) throw new Error("Choose 30 or 60 days.");
  const doomed = new Set(oldLogs(db2.shifts, days).map((s) => s.id));
  db2.shifts = db2.shifts.filter((s) => !doomed.has(s.id));
  db2.offers = db2.offers.filter((o) => !doomed.has(o.shiftId));
  return doomed.size;
}
function bindAddress(env = process.env) {
  const port = Number(env.PORT);
  return {
    host: env.SALO_HOST || "127.0.0.1",
    port: Number.isFinite(port) && port > 0 ? port : 8787
  };
}
const DIST = path.resolve(process.cwd(), "dist");
const MAX_BODY_BYTES = 256 * 1024;
let db = null;
let starting = null;
async function ready() {
  if (db) return db;
  starting ??= startBoard().catch((err) => {
    starting = null;
    throw err;
  });
  return starting;
}
async function startBoard() {
  const board = await loadDb();
  const beforeSync = JSON.stringify(board);
  refreshShifts(board);
  let changed = JSON.stringify(board) !== beforeSync;
  if (!board.sessionSecret) {
    board.sessionSecret = crypto.randomBytes(32).toString("hex");
    changed = true;
  }
  db = board;
  if (changed) await saveDb(board);
  return board;
}
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};
function json(res, code, data) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}
function text(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const UTF8 = new TextDecoder("utf-8", { fatal: true });
async function readBody(req) {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    let drained = 0;
    for await (const chunk of req) {
      drained += chunk.length;
      if (drained > MAX_BODY_BYTES * 8) break;
    }
    throw new HttpError(413, "That request is too large.");
  }
  const chunks = [];
  let size = 0;
  let overflow = false;
  for await (const chunk of req) {
    const buf = chunk;
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      overflow = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(buf);
  }
  if (overflow) throw new HttpError(413, "That request is too large.");
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) {
    const parsed = req.body;
    if (parsed && typeof parsed === "object") return parsed;
    return {};
  }
  let raw;
  try {
    raw = UTF8.decode(bytes);
  } catch {
    throw new HttpError(400, "That request must be UTF-8.");
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return parsed;
  } catch {
    throw new Error("Could not read the request.");
  }
}
const WRITE_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH", "DELETE"]);
const HOLIDAY_KINDS = ["regular", "special", "double_regular", "double_special"];
const TOKEN_WRITES_PER_MINUTE = 30;
const REFILL_PER_MS = TOKEN_WRITES_PER_MINUTE / 6e4;
const tokenBuckets = /* @__PURE__ */ new Map();
function tokenWriteWaitMs(req) {
  const address = clientAddress(req);
  const now = Date.now();
  if (tokenBuckets.size > 200) {
    for (const [key, value] of tokenBuckets) {
      if (value.tokens + (now - value.at) * REFILL_PER_MS >= TOKEN_WRITES_PER_MINUTE) tokenBuckets.delete(key);
    }
  }
  const bucket = tokenBuckets.get(address);
  const tokens = bucket ? Math.min(TOKEN_WRITES_PER_MINUTE, bucket.tokens + (now - bucket.at) * REFILL_PER_MS) : TOKEN_WRITES_PER_MINUTE;
  if (tokens >= 1) {
    tokenBuckets.set(address, { tokens: tokens - 1, at: now });
    return 0;
  }
  tokenBuckets.set(address, { tokens, at: now });
  return Math.ceil((1 - tokens) / REFILL_PER_MS);
}
function splitHost(value) {
  const lower = value.toLowerCase();
  const ipv6 = lower.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (ipv6) return { name: ipv6[1], port: ipv6[2] ?? "" };
  if (!lower.includes(":")) return { name: lower, port: "" };
  const at = lower.lastIndexOf(":");
  return { name: lower.slice(0, at), port: lower.slice(at + 1) };
}
const LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "::1"]);
const listenName = splitHost(bindAddress().host).name;
const loopbackOnly = LOOPBACK.has(listenName);
const allowedHosts = new Set(LOOPBACK);
if (!loopbackOnly) allowedHosts.add(listenName);
if (process.env.SALO_PUBLIC_URL) {
  try {
    allowedHosts.add(splitHost(new URL(process.env.SALO_PUBLIC_URL).host).name);
  } catch {
  }
}
for (const name of [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL]) {
  if (name) allowedHosts.add(splitHost(name).name);
}
function hostKey(value, secure) {
  const { name, port } = splitHost(value);
  return `${LOOPBACK.has(name) ? "loopback" : name}|${port || (secure ? "443" : "80")}`;
}
function hostAllowed(req) {
  if (!loopbackOnly) return true;
  const header = req.headers.host;
  return header ? allowedHosts.has(splitHost(header).name) : false;
}
function originKey(url) {
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return hostKey(`${url.hostname}:${port}`, url.protocol === "https:");
}
function isAllowedOrigin(origin, req) {
  const allowed = /* @__PURE__ */ new Set();
  const hostHeader = req.headers.host;
  if (hostHeader) allowed.add(hostKey(hostHeader, isSecureRequest(req)));
  const configured = process.env.SALO_PUBLIC_URL;
  if (configured) {
    try {
      allowed.add(originKey(new URL(configured)));
    } catch {
    }
  }
  return allowed.has(originKey(origin));
}
function isCrossSite(req) {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "same-site" && site !== "none") return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return !isAllowedOrigin(new URL(origin), req);
  } catch {
    return true;
  }
}
async function hasJsonBody(req) {
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type === "application/json") return true;
  if (req.method !== "DELETE") return false;
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "That request is too large.");
  }
  return size === 0;
}
async function persist() {
  await saveDb(db);
}
function isSecureRequest(req) {
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  return (process.env.SALO_PUBLIC_URL ?? "").startsWith("https://");
}
function passwordMatches(password) {
  const board = db;
  if (board.owner) return verifyPassword(board.owner, password);
  const expected = process.env.SALO_OWNER_PASSWORD;
  if (!expected) return false;
  const given = crypto.createHash("sha256").update(password, "utf8").digest();
  const want = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(given, want);
}
const LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 6e4;
const loginTries = /* @__PURE__ */ new Map();
function clientAddress(req) {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
  const address = forwarded || req.socket.remoteAddress || "unknown";
  return address.replace(/^::ffff:/, "");
}
function loginWaitMs(req) {
  const now = Date.now();
  if (loginTries.size > 200) {
    for (const [key, value] of loginTries) if (value.resetAt <= now) loginTries.delete(key);
  }
  const entry = loginTries.get(clientAddress(req));
  if (!entry || entry.resetAt <= now) return 0;
  return entry.count >= LOGIN_ATTEMPTS ? entry.resetAt - now : 0;
}
function noteFailedLogin(req) {
  const address = clientAddress(req);
  const now = Date.now();
  const entry = loginTries.get(address);
  if (!entry || entry.resetAt <= now) loginTries.set(address, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  else entry.count += 1;
}
function tooMany(res, waitMs, error) {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(waitMs / 1e3))));
  json(res, 429, { error });
}
function badPassword(res, password) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    json(res, 400, { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` });
    return true;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    json(res, 400, { error: "That password is too long." });
    return true;
  }
  return false;
}
async function api(req, res, pathname) {
  let db2 = await ready();
  const method = req.method ?? "GET";
  if (WRITE_METHODS.has(method)) {
    if (isCrossSite(req)) {
      console.warn(`[salo] refused a write from ${req.headers.origin ?? "no origin"} for ${req.headers.host ?? "no host"}`);
      return json(res, 403, { error: "This request came from another site." });
    }
    if (!await hasJsonBody(req)) return json(res, 415, { error: "These requests must be JSON." });
  }
  const parts = pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const isTokenWrite = method === "POST" && (parts[0] === "s" || parts[0] === "g") && parts[2] === "respond";
  if (isTokenWrite) {
    const waitMs = tokenWriteWaitMs(req);
    if (waitMs > 0) return tooMany(res, waitMs, "Too many answers from this device. Try again shortly.");
  }
  const cookies = readCookies(req.headers.cookie);
  const signedIn = sessionValid(db2.sessionSecret, cookies[SESSION_COOKIE]);
  const passwordSet = Boolean(db2.owner || process.env.SALO_OWNER_PASSWORD);
  const startSession = () => {
    res.setHeader("Set-Cookie", sessionCookie(issueSession(db2.sessionSecret), isSecureRequest(req)));
  };
  if (parts[0] === "auth") {
    if (pathname === "/api/auth" && method === "GET") {
      return json(res, 200, { configured: passwordSet, signedIn });
    }
    if (pathname === "/api/auth/login" && method === "POST") {
      const waitMs = loginWaitMs(req);
      if (waitMs > 0) return tooMany(res, waitMs, "Too many sign-in attempts. Try again later.");
      const body = await readBody(req);
      const password = text(body.password);
      if (!password || password.length > MAX_PASSWORD_LENGTH || !passwordMatches(password)) {
        noteFailedLogin(req);
        return json(res, 401, { error: "Wrong password." });
      }
      loginTries.delete(clientAddress(req));
      startSession();
      return json(res, 200, { state: state(db2) });
    }
    if (pathname === "/api/auth/setup" && method === "POST") {
      if (passwordSet) return json(res, 409, { error: "An owner password is already set." });
      const waitMs = loginWaitMs(req);
      if (waitMs > 0) return tooMany(res, waitMs, "Too many tries just now. Try again later.");
      const body = await readBody(req);
      const password = text(body.password);
      if (badPassword(res, password)) return;
      db2.owner = hashPassword(password);
      await persist();
      startSession();
      return json(res, 200, { state: state(db2) });
    }
    if (pathname === "/api/auth/password" && method === "POST") {
      if (!signedIn) return json(res, 401, { error: "Sign in first." });
      const body = await readBody(req);
      const current = text(body.current);
      const next = text(body.password);
      if (!passwordMatches(current)) return json(res, 401, { error: "Wrong current password." });
      if (badPassword(res, next)) return;
      db2.owner = hashPassword(next);
      db2.sessionSecret = crypto.randomBytes(32).toString("hex");
      await persist();
      startSession();
      return json(res, 200, { ok: true });
    }
    if (pathname === "/api/auth/logout" && method === "POST") {
      res.setHeader("Set-Cookie", clearSessionCookie(isSecureRequest(req)));
      return json(res, 200, { ok: true });
    }
  }
  const answerLink = parts[0] === "s" || parts[0] === "g";
  if (!answerLink && passwordSet && !signedIn) {
    return json(res, 401, { error: "Sign in to continue." });
  }
  const store = () => activeStore(db2);
  if (pathname === "/api/state" && method === "GET") return json(res, 200, state(db2));
  if (pathname === "/api/business" && method === "PUT") {
    const body = await readBody(req);
    const business = db2.businesses.length ? updateBusiness(store(), body) : createBusiness(db2, body);
    await persist();
    return json(res, 200, { business, state: state(db2) });
  }
  if (pathname === "/api/businesses" && method === "POST") {
    const body = await readBody(req);
    const business = createBusiness(db2, body);
    await persist();
    return json(res, 200, { business, state: state(db2) });
  }
  if (pathname === "/api/businesses/active" && method === "PUT") {
    const body = await readBody(req);
    switchBusiness(db2, text(body.id));
    await persist();
    return json(res, 200, state(db2));
  }
  if (parts[0] === "businesses" && parts[1] && method === "DELETE") {
    deleteBusiness(db2, parts[1]);
    await persist();
    return json(res, 200, state(db2));
  }
  if (pathname === "/api/staff" && method === "POST") {
    const body = await readBody(req);
    const staff = addStaff(store(), body);
    await persist();
    return json(res, 200, { staff, state: state(db2) });
  }
  if (parts[0] === "staff" && parts[1]) {
    if (method === "PATCH") {
      const body = await readBody(req);
      const staff = updateStaff(store(), parts[1], body);
      await persist();
      return json(res, 200, { staff, state: state(db2) });
    }
    if (method === "DELETE") {
      deleteStaff(store(), parts[1]);
      await persist();
      return json(res, 200, { state: state(db2) });
    }
  }
  if (pathname === "/api/shifts" && method === "POST") {
    const body = await readBody(req);
    const detail = createShift(store(), {
      date: text(body.date),
      start: text(body.start),
      end: text(body.end),
      role: text(body.role, "Staff"),
      slots: Number(body.slots ?? 1),
      note: text(body.note)
    });
    await persist();
    return json(res, 200, detail);
  }
  if (parts[0] === "shifts" && parts[1]) {
    const id = parts[1];
    if (method === "GET" && parts.length === 2) {
      return json(res, 200, shiftDetail(store(), id));
    }
    if (method === "POST" && parts[2] === "offers") {
      await readBody(req);
      const result = sendOffers(store(), id);
      await persist();
      return json(res, 200, { ...result, detail: shiftDetail(store(), id) });
    }
    if (method === "POST" && parts[2] === "resend") {
      const result = sendOffers(store(), id, { onlyPending: true });
      await persist();
      return json(res, 200, { ...result, detail: shiftDetail(store(), id) });
    }
    if (method === "POST" && parts[2] === "confirm") {
      const body = await readBody(req);
      const detail = confirmOffer(store(), id, text(body.offerId));
      await persist();
      return json(res, 200, detail);
    }
    if (method === "POST" && parts[2] === "close") {
      const detail = closeShift(store(), id);
      await persist();
      return json(res, 200, detail);
    }
    if (method === "DELETE" && parts.length === 2) {
      deleteShift(store(), id);
      await persist();
      return json(res, 200, { state: state(db2) });
    }
  }
  if (parts[0] === "s" && parts[1]) {
    if (method === "GET") return json(res, 200, staffViewByToken(db2, parts[1]));
    if (method === "POST" && parts[2] === "respond") {
      const body = await readBody(req);
      const response = body.response === "no" ? "no" : "yes";
      const result = respondByToken(db2, parts[1], response);
      await persist();
      return json(res, 200, { ...result, view: staffViewByToken(db2, parts[1]) });
    }
  }
  if (parts[0] === "g" && parts[1]) {
    if (method === "GET") return json(res, 200, groupViewByToken(db2, parts[1]));
    if (method === "POST" && parts[2] === "respond") {
      const body = await readBody(req);
      const response = body.response === "no" ? "no" : "yes";
      const result = respondGroupByToken(db2, parts[1], text(body.staffId), response);
      await persist();
      return json(res, 200, { ...result, view: groupViewByToken(db2, parts[1]) });
    }
  }
  if (pathname === "/api/holidays" && method === "POST") {
    const body = await readBody(req);
    const kind = text(body.kind, "special");
    if (!HOLIDAY_KINDS.includes(kind)) throw new Error("Choose a holiday type.");
    const holiday = {
      date: text(body.date),
      name: readableText(text(body.name, "Holiday").trim(), 80) || "Holiday",
      kind
    };
    if (!isRealDate(holiday.date)) throw new Error("A valid date is required.");
    addHolidayToDb(store(), holiday);
    await persist();
    return json(res, 200, { state: state(db2) });
  }
  if (parts[0] === "holidays" && parts[1] && method === "DELETE") {
    removeHolidayFromDb(store(), decodeURIComponent(parts[1]));
    await persist();
    return json(res, 200, { state: state(db2) });
  }
  if (pathname === "/api/settings" && method === "PUT") {
    const body = await readBody(req);
    const business = updateBusiness(store(), body);
    await persist();
    return json(res, 200, { business, state: state(db2) });
  }
  if (pathname === "/api/reset" && method === "POST") {
    db2 = await resetDb(db2);
    return json(res, 200, state(db2));
  }
  if (pathname === "/api/logs/prune" && method === "POST") {
    const body = await readBody(req);
    const removed = deleteOldLogs(store(), Number(body.days));
    await persist();
    return json(res, 200, { removed, state: state(db2) });
  }
  if (pathname === "/api/export.csv") {
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="salo-shifts.csv"',
      "Cache-Control": "no-store"
    });
    res.end(csv(store()));
    return;
  }
  json(res, 404, { error: "No such endpoint." });
}
function serveStatic(res, pathname) {
  const indexPath = path.join(DIST, "index.html");
  if (!fs.existsSync(indexPath)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><meta charset="utf-8"><title>Salo</title><body style="font-family:system-ui;padding:2rem;background:#FBF5EC;color:#201D18"><h1>Salo API</h1><p>The API is running on this port. In development, open <a href="http://127.0.0.1:5173">127.0.0.1:5173</a>. For the production build: <code>npm run build</code>, then restart this process.</p></body>'
    );
    return;
  }
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(DIST, path.normalize(safePath).replace(/^([/\\])+/, ""));
  const relative = path.relative(DIST, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(indexPath).pipe(res);
}
function errorStatus(err) {
  if (err instanceof HttpError) return err.status;
  if (err instanceof MissingBoardStorage) return 500;
  if (err instanceof NotFound) return 404;
  return 400;
}
async function handler(req, res) {
  try {
    if (!hostAllowed(req)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
      res.end("Forbidden host");
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith("/api/")) {
      await api(req, res, pathname);
      return;
    }
    serveStatic(res, pathname);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Something went wrong.";
    const status = errorStatus(err);
    if (!res.headersSent) json(res, status, { error: message });
    else res.end();
  }
}
const config = { api: { bodyParser: false } };
async function salo(req, res) {
  await handler(req, res);
}
export {
  config,
  salo as default
};
