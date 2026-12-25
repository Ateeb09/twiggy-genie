"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";

type Profile = { name: string; email: string; diet: string; allergens: string[]; budget: number; city: string; address: string };
type Cart = { restaurant: { name: string; is_open: boolean } | null; items: { dish_id: string; name: string; price: number; quantity: number; line_total: number }[]; subtotal: number; eta_minutes: number | null; budget: number };
type Order = { order_id: string; status: string; minutes_remaining: number; restaurant_name: string; total: number; items: { name: string; quantity: number }[] };

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const SUGGESTIONS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Chicken biryani for two",
  "A dessert under ₹150",
  "Kuch halka sa lunch chahiye",
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
  return j as T;
}

// ---------------- Auth ----------------
function AuthScreen({ onDone }: { onDone: (p: Profile) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const body = mode === "login"
        ? { email: f.get("email"), password: f.get("password") }
        : {
            name: f.get("name"), email: f.get("email"), password: f.get("password"), diet: f.get("diet"),
            allergens: f.getAll("allergens"), city: f.get("city"), address: f.get("address") || undefined,
            budget: Number(f.get("budget") || 500),
          };
      const { user } = await api<{ user: Profile }>(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(body) });
      onDone(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth card">
      <div className="tabs">
        <button className={`btn ${mode === "login" ? "" : "ghost"}`} onClick={() => setMode("login")}>Log in</button>
        <button className={`btn ${mode === "signup" ? "" : "ghost"}`} onClick={() => setMode("signup")}>Sign up</button>
      </div>
      <form onSubmit={submit}>
        {mode === "signup" && <label>Name<input name="name" required /></label>}
        <label>Email<input name="email" type="email" required /></label>
        <label>Password<input name="password" type="password" minLength={8} required /></label>
        {mode === "signup" && (
          <>
            <label>Diet
              <select name="diet" defaultValue="veg">
                <option value="veg">Vegetarian</option><option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option><option value="nonveg">Non-veg</option>
              </select>
            </label>
            <label>Allergens
              <div className="checks">{ALLERGENS.map((a) => <label key={a}><input type="checkbox" name="allergens" value={a} />{a.replace("_", " ")}</label>)}</div>
            </label>
            <label>City<select name="city" defaultValue="Bengaluru">{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Address<input name="address" placeholder="Flat, street, area" /></label>
            <label>Default budget per order (₹)<input name="budget" type="number" min={50} defaultValue={500} /></label>
          </>
        )}
        {error && <div className="error">{error}</div>}
        <button className="btn" disabled={busy}>{busy ? "…" : mode === "login" ? "Log in" : "Create account"}</button>
      </form>
    </div>
  );
}

// ---------------- Chat message rendering ----------------
function ToolCall({ part }: { part: Record<string, unknown> }) {
  const name = (part.toolName as string) ?? String(part.type).replace(/^tool-/, "");
  const state = part.state as string;
  const out = part.output as { isError?: boolean; content?: { text?: string }[] } | undefined;
  const failed = state === "output-error" || out?.isError;
  const errText = (part.errorText as string) ?? out?.content?.map((c) => c.text).join(" ");
  const icon = state === "output-available" || state === "output-error" ? (failed ? "✗" : "✓") : "…";
  return (
    <details className="tool">
      <summary>
        🔧 <span className="name">{name}</span> <span className={failed ? "bad" : "ok"}>{icon}</span>
        {failed && errText ? <span className="bad"> {errText.slice(0, 140)}</span> : null}
      </summary>
      <pre>input: {JSON.stringify(part.input, null, 2)}</pre>
      {out !== undefined && <pre>output: {JSON.stringify(out, null, 2).slice(0, 3000)}</pre>}
    </details>
  );
}

function Message({ m }: { m: UIMessage }) {
  if (m.role === "user") {
    return <div className="msg user">{m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}</div>;
  }
  return (
    <div className="msg assistant">
      {m.parts.map((p, i) => {
        if (p.type === "text") return p.text.trim() ? <div key={i} className="bubble">{p.text}</div> : null;
        if (p.type === "dynamic-tool" || p.type.startsWith("tool-")) return <ToolCall key={i} part={p as unknown as Record<string, unknown>} />;
        return null; // reasoning and step markers are not shown
      })}
    </div>
  );
}

// ---------------- Side panel ----------------
function OrderTracker({ refreshKey }: { refreshKey: number }) {
  const [order, setOrder] = useState<Order | null>(null);
  useEffect(() => {
    let es: EventSource | null = null;
    api<Order>("/api/orders/latest").then((o) => {
      setOrder(o);
      if (o.status === "DELIVERED" || o.status === "CANCELLED") return;
      es = new EventSource(`/api/orders/${o.order_id}/stream`); // G3: live updates over SSE
      es.addEventListener("status", (ev) => setOrder(JSON.parse((ev as MessageEvent).data)));
    }).catch(() => setOrder(null));
    return () => es?.close();
  }, [refreshKey]);

  if (!order) return null;
  const idx = STEPS.indexOf(order.status);
  return (
    <div className="card">
      <h3>Latest order</h3>
      <div className="row"><b>{order.restaurant_name}</b><span>₹{order.total}</span></div>
      <div className="muted">{order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</div>
      <div className="steps">{STEPS.map((s, i) => <div key={s} className={i <= idx ? "on" : ""} />)}</div>
      <div className="row">
        <span className="status">{order.status.replaceAll("_", " ")}</span>
        {order.status !== "DELIVERED" && order.status !== "CANCELLED" && <span className="muted">~{order.minutes_remaining} min</span>}
      </div>
    </div>
  );
}

function CartPanel({ cart }: { cart: Cart | null }) {
  return (
    <div className="card">
      <h3>Cart</h3>
      {!cart?.items.length ? <div className="muted">Empty. Ask Genie for something.</div> : (
        <>
          <div className="muted" style={{ marginBottom: 6 }}>{cart.restaurant?.name}</div>
          {cart.items.map((i) => <div className="row" key={i.dish_id}><span>{i.quantity}× {i.name}</span><span>₹{i.line_total}</span></div>)}
          <div className="row total"><span>Total</span><span>₹{cart.subtotal}</span></div>
          <div className="muted">ETA ~{cart.eta_minutes} min · budget ₹{cart.budget}{cart.subtotal > cart.budget ? " · over budget" : ""}</div>
        </>
      )}
    </div>
  );
}

// ---------------- Main ----------------
function Chat({ profile, onLogout }: { profile: Profile; onLogout: () => void }) {
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<Cart | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const bottom = useRef<HTMLDivElement>(null);
  const { messages, sendMessage, status, error } = useChat({ transport: new DefaultChatTransport({ api: "/api/chat" }) });

  const refresh = useCallback(() => {
    api<Cart>("/api/cart").then(setCart).catch(() => {});
    setRefreshKey((k) => k + 1);
  }, []);

  // Refresh the cart panel whenever a tool call finishes and when a reply completes.
  const toolDone = messages.flatMap((m) => m.parts).filter((p) => (p as { state?: string }).state === "output-available").length;
  useEffect(() => { refresh(); }, [toolDone, status === "ready", refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const busy = status === "submitted" || status === "streaming";
  const send = (text: string) => { if (!text.trim() || busy) return; sendMessage({ text }); setInput(""); };

  return (
    <>
      <div className="topbar">
        <div className="brand">Twiggy <span>Genie</span></div>
        <div className="muted">{profile.name || profile.email} · {profile.diet}{profile.allergens.length ? ` · no ${profile.allergens.join(", ")}` : ""} · {profile.city} <button className="link" onClick={onLogout}>Log out</button></div>
      </div>
      <div className="layout">
        <div className="chat">
          <div className="messages">
            {!messages.length && <div className="muted">Tell Genie what you feel like eating. It will find dishes that fit your diet and allergens, show you a preview, and only order after you say yes.</div>}
            {messages.map((m) => <Message key={m.id} m={m} />)}
            {status === "submitted" && <div className="muted">Genie is thinking…</div>}
            {error && <div className="error">Something went wrong: {error.message}</div>}
            <div ref={bottom} />
          </div>
          {!messages.length && <div className="chips">{SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>}
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. something spicy under ₹300, no peanuts" />
            <button className="btn" disabled={busy || !input.trim()}>Send</button>
          </form>
        </div>
        <div className="side">
          <CartPanel cart={cart} />
          <OrderTracker refreshKey={refreshKey} />
        </div>
      </div>
    </>
  );
}

export default function GenieApp() {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  useEffect(() => { api<{ user: Profile }>("/api/me").then((r) => setProfile(r.user)).catch(() => setProfile(null)); }, []);
  const logout = async () => { await api("/api/auth/logout", { method: "POST" }); setProfile(null); };

  if (profile === undefined) return <div className="muted" style={{ padding: 24 }}>Loading…</div>;
  if (!profile) return (<><div className="topbar"><div className="brand">Twiggy <span>Genie</span></div></div><AuthScreen onDone={setProfile} /></>);
  return <Chat profile={profile} onLogout={logout} />;
}
