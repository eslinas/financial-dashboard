import React, { useEffect, useState, useRef } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

const fmtDate = (d) =>
  new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
const fmtPct = (n) => (Number.isFinite(n) ? `${(+n).toFixed(2)}%` : "");
const fmtNum = (n) =>
  Number.isFinite(n) ? (+n).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "";

const FRED_API_KEY = "54e676f273ed135c59693e8d7401ec7f";

// ---------- tooltip ----------
const Tool = ({ active, payload, label, unit }) => {
  if (active && payload && payload.length) {
    const v = payload[0].value;
    return (
      <div style={{ background: "#111", color: "#fff", padding: "8px 10px", borderRadius: 8 }}>
        <div style={{ opacity: 0.8, fontSize: 12 }}>{fmtDate(label)}</div>
        <div style={{ marginTop: 4, fontWeight: 600 }}>
          {unit === "%" ? fmtPct(v) : fmtNum(v)}
        </div>
      </div>
    );
  }
  return null;
};

// ---------- env routing ----------
const IS_PAGES = typeof window !== "undefined" && window.location.hostname.endsWith("github.io");

// FRED can be called directly both locally (via proxy) and on Pages.
const FRED_BASE = IS_PAGES
  ? "https://api.stlouisfed.org/fred/series/observations"
  : "/fred/series/observations";

// Stooq: use local proxy in dev; on Pages use a read-only CORS proxy (r.jina.ai) to fetch the CSV.
const stooqUrl = (symbol) =>
  IS_PAGES
    ? `https://r.jina.ai/http://stooq.com/q/d/l/?s=${symbol}&i=d`
    : `/stooq/q/d/l/?s=${symbol}&i=d`;

// ---------- fetch helpers (with simple retry + clearer errors) ----------
const _fetch = async (url, toText) => {
  const res = await fetch(url, { method: "GET" });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${res.statusText} – ${t.slice(0, 200)}`);
  }
  return toText ? res.text() : res.json();
};

const fetchJSON = async (url, tries = 2) => {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try { return await _fetch(url, false); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Failed to fetch JSON");
};

const fetchText = async (url, tries = 2) => {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try { return await _fetch(url, true); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Failed to fetch text");
};

// ---------- parsers ----------
const parseFredSeries = (raw, key) => {
  const obs = raw?.observations || [];
  return obs
    .map((o) => ({ date: o.date, [key]: parseFloat(o.value) }))
    .filter((d) => Number.isFinite(d[key]));
};

const computeRSIFromSeries = (rows, valueKey = "close", period = 14) => {
  const closes = rows.map((r) => r[valueKey]);
  if (closes.length < period + 1) return [];
  const out = [];
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const ch = closes[i] - closes[i - 1];
    gains += Math.max(ch, 0);
    losses += Math.max(-ch, 0);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  let rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
  out.push({ rsi: 100 - 100 / (1 + rs), idx: period });
  for (let i = period + 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const gain = Math.max(ch, 0);
    const loss = Math.max(-ch, 0);
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
    out.push({ rsi: 100 - 100 / (1 + rs), idx: i });
  }
  return out.map((pt) => ({ date: rows[pt.idx].date, rsi: pt.rsi }));
};

// Stooq CSV: date,open,high,low,close,volume
const parseStooqCSV = (csv) => {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const rows = lines.slice(1).map((line) => {
    const [date, , , , close] = line.split(",");
    return { date, close: parseFloat(close), price: parseFloat(close) };
  }).filter((d) => Number.isFinite(d.close));
  rows.sort((a, b) => new Date(a.date) - new Date(b.date));
  return rows;
};

export default function FinancialDashboard() {
  const [rsiData, setRsiData] = useState([]);
  const [russellData, setRussellData] = useState([]);
  const [yieldData, setYieldData] = useState([]);
  const [m2Data, setM2Data] = useState([]);
  const [ffrData, setFFRData] = useState([]);
  const [errors, setErrors] = useState([]);
  const fetchedRef = useRef(false);

  useEffect(() => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;

    // RSI from S&P 500 (Stooq)
    (async () => {
      try {
        const csv = await fetchText(stooqUrl("^spx"));
        const rows = parseStooqCSV(csv);
        const rsi = computeRSIFromSeries(rows, "close", 14).slice(-100);
        setRsiData(rsi);
      } catch (e) {
        setErrors((p) => [...p, `RSI (S&P500 via Stooq): ${String(e)}`]);
      }
    })();

    // Russell via IWM (Stooq)
    (async () => {
      try {
        const csv = await fetchText(stooqUrl("IWM.US"));
        const rows = parseStooqCSV(csv).slice(-100);
        setRussellData(rows);
      } catch (e) {
        setErrors((p) => [...p, `IWM (Stooq): ${String(e)}`]);
      }
    })();

    // 10Y (FRED)
    (async () => {
      try {
        const dgs10 = await fetchJSON(`${FRED_BASE}?series_id=DGS10&observation_start=2015-01-01&api_key=${FRED_API_KEY}&file_type=json`);
        setYieldData(parseFredSeries(dgs10, "yield").slice(-100));
      } catch (e) {
        setErrors((p) => [...p, `10Y Yield (FRED): ${String(e)}`]);
      }
    })();

    // M2 (FRED)
    (async () => {
      try {
        const m2 = await fetchJSON(`${FRED_BASE}?series_id=M2SL&observation_start=2015-01-01&api_key=${FRED_API_KEY}&file_type=json`);
        setM2Data(parseFredSeries(m2, "m2").slice(-100));
      } catch (e) {
        setErrors((p) => [...p, `M2 (FRED): ${String(e)}`]);
      }
    })();

    // FFR (FRED)
    (async () => {
      try {
        const ffr = await fetchJSON(`${FRED_BASE}?series_id=FEDFUNDS&observation_start=2015-01-01&api_key=${FRED_API_KEY}&file_type=json`);
        setFFRData(parseFredSeries(ffr, "ffr").slice(-120));
      } catch (e) {
        setErrors((p) => [...p, `FFR (FRED): ${String(e)}`]);
      }
    })();
  }, []);

  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-4">📈 Financial Dashboard</h1>

      {errors.length > 0 && (
        <div style={{ color: "red", marginBottom: 12 }}>
          <strong>Errors:</strong>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          {IS_PAGES && (
            <div style={{ fontSize: 12, opacity: 0.8, marginTop: 6 }}>
              Tip: If FRED still says “Failed to fetch”, try disabling ad/privacy blockers for github.io or open in an incognito window.
            </div>
          )}
        </div>
      )}

      {/* RSI */}
      <section className="mb-8">
        <h2 className="text-xl mb-2">RSI (S&P 500)</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={rsiData}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="date" tickFormatter={fmtDate} />
            <YAxis domain={[0, 100]} />
            <Tooltip content={<Tool unit="" />} />
            <Line type="monotone" dataKey="rsi" stroke="#7aa2ff" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </section>

      {/* Russell */}
      <section className="mb-8">
        <h2 className="text-xl mb-2">Russell 2000 (IWM proxy)</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={russellData}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="date" tickFormatter={fmtDate} />
            <YAxis />
            <Tooltip content={<Tool unit="" />} />
            <Line type="monotone" dataKey="price" stroke="#34d399" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </section>

      {/* 10Y Yield */}
      <section>
        <h2 className="text-xl mb-2">10-Year Treasury Yield</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={yieldData}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="date" tickFormatter={fmtDate} />
            <YAxis tickFormatter={(v) => `${v.toFixed(1)}%`} />
            <Tooltip content={<Tool unit="%" />} />
            <Line type="monotone" dataKey="yield" stroke="#f59e0b" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </section>

      {/* M2 */}
      <section className="mt-8">
        <h2 className="text-xl mb-2">M2 Money Supply (US)</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={m2Data}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="date" tickFormatter={fmtDate} />
            <YAxis tickFormatter={(v) => fmtNum(v)} />
            <Tooltip content={<Tool unit="" />} />
            <Line type="monotone" dataKey="m2" stroke="#8b5cf6" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </section>

      {/* FFR */}
      <section className="mt-8">
        <h2 className="text-xl mb-2">Effective Federal Funds Rate</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={ffrData}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="date" tickFormatter={fmtDate} />
            <YAxis tickFormatter={(v) => `${v.toFixed(2)}%`} />
            <Tooltip content={<Tool unit="%" />} />
            <Line type="monotone" dataKey="ffr" stroke="#22c55e" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}
