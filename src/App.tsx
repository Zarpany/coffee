import { useState, useRef, useEffect, useCallback } from "react";

// ─── Config ─────────────────────────────────────────────────────────────────
// Ajusta esta base si tu API PHP vive en otra ruta/dominio.
const API_BASE = "/api";

// ─── Types ────────────────────────────────────────────────────────────────────
// string genérico (no una unión fija de claves) a propósito: los productos de
// venta salen de la base de datos, así que agregar uno nuevo en `productos`
// (tabla) no debe requerir tocar este archivo ni recompilar.
type ProductId = string;

interface ProductoApi {
  id: number;
  clave: ProductId;
  nombre: string;
  emoji: string;
  precio: number;
  costo_unitario: number;
  fondo: string | null;   // hex, viene de la tabla `colores` vía productos.php
  acento: string | null;  // hex, viene de la tabla `colores` vía productos.php
}

interface InventarioItem {
  clave: string;
  nombre: string;
  emoji: string;
  stock_actual: number;
  stock_minimo: number;
}

interface InsumoCompra {
  clave: string;
  nombre: string;
  emoji: string;
  precio: number;
  fondo: string | null;   // hex de la tabla `colores` (opcional: solo si el insumo tiene color_id)
  acento: string | null;
}

interface InsumoEspecial {
  clave: string;
  nombre: string;
  emoji: string;
  precio: number;               // total pagado en la ultima compra
  rendimiento_compra: number | null; // unidades que trajo esa ultima compra
  stock: number;
  fondo: string | null;
  acento: string | null;
}

interface VentaLog {
  id: number;
  producto_clave: ProductId;
  producto: string;
  emoji: string;
  cantidad: number;
  monto_total: number;
  fecha_hora: string;
}

interface CompraLog {
  id: number;
  producto_clave: string | null;
  producto: string | null;
  emoji: string | null;
  descripcion: string | null;
  cantidad: number;
  monto_total: number;
  fecha_hora: string;
}

interface Balance {
  total_ventas: number;
  total_costos_insumos: number;
  total_compras: number;
  ganancia_dia: number;
  deuda_inicial: number;
  balance_real: number;
}

// ─── Static Data ────────────────────────────────────────────────────────────
const soloDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 7);

// Color de respaldo si un producto no tiene color_id asignado en la base
// (fondo/acento vienen NULL de productos.php en ese caso)
const DEFAULT_COLORS = { bg: "var(--color-surface)", accent: "var(--color-text)" };

const fmt = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("es-CL");

// ─── API helpers ──────────────────────────────────────────────────────────────
async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}/${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `POST ${path} → ${res.status}`);
  }
  return res.json();
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [tab, setTab]           = useState<"ventas" | "compras">("ventas");
  const [multiplier, setMult]   = useState("");
  const [showEnd, setShowEnd]   = useState(false);
  // Compra "especial" (pan, pastel...): la persona escribe cuanto gasto y cuantas unidades trajo
  const [loteSel, setLoteSel]     = useState<InsumoEspecial | null>(null);
  const [loteGasto, setLoteGasto] = useState("");
  const [loteCant, setLoteCant]   = useState("");
  const [showStats, setShowStats] = useState(false);
  const [customAmount, setCustom] = useState("");
  // Panel lateral para borrar ventas y compras de la jornada en curso
  const [showEdit, setShowEdit] = useState(false);
  const [editTab, setEditTab]   = useState<"ventas" | "compras">("ventas");
  const [confirmDel, setConfirmDel] = useState<string | null>(null); // "venta-12" / "compra-7"
  const [flash, setFlash] = useState<{ msg: string; positive: boolean } | null>(null);

  // ── Datos que antes vivían en localStorage / memoria, ahora vienen del backend ──
  const [productos, setProductos] = useState<ProductoApi[]>([]);
  const [inventario, setInventario] = useState<InventarioItem[]>([]);
  const [insumosCompra, setInsumosCompra] = useState<InsumoCompra[]>([]);
  const [especiales, setEspeciales] = useState<InsumoEspecial[]>([]);
  const [ventasHoy, setVentasHoy] = useState<VentaLog[]>([]);
  const [comprasHoy, setComprasHoy] = useState<CompraLog[]>([]);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Carga inicial + refresco tras cada acción ──
  const refreshAll = useCallback(async () => {
    try {
      setError(null);
      const [catalogo, hist, bal] = await Promise.all([
        apiGet<{ productos: ProductoApi[]; inventario: InventarioItem[]; insumos_compra: InsumoCompra[]; insumos_especiales: InsumoEspecial[] }>("productos.php"),
        apiGet<{ ventas: VentaLog[]; compras: CompraLog[] }>("historial.php"),
        apiGet<Balance>("balance.php"),
      ]);
      setProductos(catalogo.productos);
      setInventario(catalogo.inventario);
      setInsumosCompra(catalogo.insumos_compra ?? []);
      setEspeciales(catalogo.insumos_especiales ?? []);
      setVentasHoy(hist.ventas);
      setComprasHoy(hist.compras);
      setBalance(bal);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cargar datos");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // ── Derived: costo unitario por clave, para mostrar en botones ──
  const unitCosts: Record<string, number> = {};
  productos.forEach(p => { unitCosts[p.clave] = p.costo_unitario; });


  // ─── Actions ───────────────────────────────────────────────────────────────
  const triggerFlash = (msg: string, positive: boolean) => {
    setFlash({ msg, positive });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1400);
  };

  const handleProduct = async (item: ProductoApi) => {
    const qty = parseInt(multiplier || "1", 10);
    try {
      await apiPost("vender.php", { producto_clave: item.clave, cantidad: qty });
      triggerFlash(`+${qty > 1 ? qty + "× " : ""}${item.emoji} ${fmt(item.precio * qty)}`, true);
      setMult("");
      await refreshAll();
    } catch (e) {
      triggerFlash(e instanceof Error ? e.message : "Error al vender", false);
    }
  };

  const handlePurchase = async (claveOMotivo: string | null, amount: number, emoji: string, descripcion?: string) => {
    try {
      await apiPost("comprar.php", {
        producto_clave: claveOMotivo,
        monto_total: amount,
        descripcion: descripcion ?? null,
      });
      triggerFlash(`${emoji} −${fmt(amount)}`, false);
      await refreshAll();
    } catch (e) {
      triggerFlash(e instanceof Error ? e.message : "Error al comprar", false);
    }
  };

  const gastoNum = parseInt(loteGasto || "0", 10);
  const cantNum  = parseInt(loteCant  || "0", 10);

  const abrirLote = (e: InsumoEspecial) => { setLoteSel(e); setLoteGasto(""); setLoteCant(""); };
  const cerrarLote = () => setLoteSel(null);

  const handleLote = async () => {
    if (!loteSel || gastoNum <= 0 || cantNum <= 0) return;
    try {
      await apiPost("comprar.php", {
        producto_clave: loteSel.clave,
        cantidad: cantNum,
        monto_total: gastoNum,
        descripcion: `${loteSel.nombre} ×${cantNum}`,
      });
      triggerFlash(`${loteSel.emoji} −${fmt(gastoNum)}`, false);
      cerrarLote();
      await refreshAll();
    } catch (e) {
      triggerFlash(e instanceof Error ? e.message : "Error al registrar la compra", false);
    }
  };

  const handleCustomPurchase = async () => {
    const val = parseInt(customAmount.replace(/\D/g, ""), 10);
    if (!val) return;
    await handlePurchase(null, val, "💸", "Otro gasto");
    setCustom("");
  };

  const handleAnular = async (tipo: "venta" | "compra", id: number) => {
    try {
      await apiPost("anular.php", { tipo, id });
      triggerFlash(tipo === "venta" ? "Venta borrada" : "Compra borrada", false);
      await refreshAll();
    } catch (e) {
      triggerFlash(e instanceof Error ? e.message : "No se pudo borrar", false);
    } finally {
      setConfirmDel(null);
    }
  };

  const closeEdit = () => { setShowEdit(false); setConfirmDel(null); };

  const handleNewDay = async () => {
    try {
      await apiPost("cerrar_dia.php", {});
      setShowEnd(false);
      await refreshAll();
    } catch (e) {
      triggerFlash(e instanceof Error ? e.message : "Error al cerrar el día", false);
    }
  };

  // ─── Date header ──────────────────────────────────────────────────────────
  const dateStr = new Date().toLocaleDateString("es-CL", {
    weekday: "long", day: "numeric", month: "short",
  }).toUpperCase();

  const totalSales     = balance?.total_ventas ?? 0;
  const totalCosts     = balance?.total_costos_insumos ?? 0;
  const totalPurchases = balance?.total_compras ?? 0;
  const gananciaHoy    = balance?.ganancia_dia ?? 0;
  const carryDebt      = balance?.deuda_inicial ?? 0;
  const balanceReal    = balance?.balance_real ?? 0;

  if (loading) {
    return <div className="app"><p style={{ padding: "2rem", textAlign: "center" }}>Cargando…</p></div>;
  }

  return (
    <div className="app">

      {/* ── Error banner ── */}
      {error && (
        <div style={{ background: "#fee2e2", color: "#991b1b", padding: "0.5rem 1rem", fontSize: "0.8rem" }}>
          ⚠ {error} — revisa que la API PHP esté disponible en {API_BASE}
        </div>
      )}

      {/* ── Header ── */}
      <header className="header">
        <p className="header-meta">Puesto Parque de las Banderas · {dateStr}</p>
        <div className="header-stats">
          <Stat
            label={balanceReal >= 0 ? "Balance real (ganancia)" : "Balance real (déficit)"}
            value={fmt(balanceReal)}
            color={balanceReal >= 0 ? "var(--color-green)" : "var(--color-red)"} />
          <Stat label="Ventas hoy"   value={fmt(totalSales)}     color="var(--color-amber)" />
          <Stat label="Compras hoy"  value={fmt(totalPurchases)} color="var(--color-red)" />
          {carryDebt > 0 && (
            <div className="debt-badge">⚠ Deuda anterior {fmt(carryDebt)}</div>
          )}
        </div>
        <button className="history-btn" title="Estadísticas y cuentas" onClick={() => setShowStats(true)}>🕐</button>
      </header>

      {/* ── Tabs ── */}
      <div className="tabs">
        <button className={`tab-btn ${tab === "ventas" ? "active-ventas" : ""}`}
          onClick={() => setTab("ventas")}>Ventas</button>
        <button className={`tab-btn ${tab === "compras" ? "active-compras" : ""}`}
          onClick={() => setTab("compras")}>Compras</button>
      </div>

      {/* ── Flash ── */}
      {flash && (
        <div className="flash-wrap">
          <div className={`flash-pill ${flash.positive ? "positive" : "negative"}`}>{flash.msg}</div>
        </div>
      )}

      {/* ════════════════ VENTAS TAB ════════════════ */}
      {tab === "ventas" && (
        <div className="page-content">

          {/* Multiplier strip */}
          <div className="mult-strip">
            <span className="mult-label">Cant.</span>
            {["2","3","4","5","6","8","10"].map(n => (
              <button key={n}
                className={`mult-btn ${multiplier === n ? "active" : ""}`}
                onClick={() => setMult(multiplier === n ? "" : n)}>
                {n}
              </button>
            ))}
            {multiplier && <span className="mult-active-label">×{multiplier} activo</span>}
          </div>

          {/* Product grid */}
          <div className="grid-2">
            {productos.map(item => (
              <ProductBtn key={item.clave} item={item} multiplier={multiplier}
                unitCost={unitCosts[item.clave] ?? 0} onTap={handleProduct} />
            ))}
          </div>

          {/* Bottom actions */}
          <div className="action-row">
            <button className="action-btn action-btn-secondary" onClick={() => setTab("compras")}>
              🛒 Registrar compra
            </button>
            <button className="action-btn action-btn-green" onClick={() => setShowEnd(true)}>
              📊 Finalizar día
            </button>
          </div>

          {/* Sales log */}
          {ventasHoy.length > 0 && (
            <div className="card">
              <p className="card-label">Últimas ventas</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", maxHeight: "7rem", overflowY: "auto" }}>
                {ventasHoy.slice(0, 10).map((t) => {
                  const cost   = (unitCosts[t.producto_clave] ?? 0) * t.cantidad;
                  const margin = t.monto_total - cost;
                  return (
                    <div key={t.id} className="log-row">
                      <span className="log-row-name">
                        {t.emoji} {t.producto}{t.cantidad > 1 ? ` ×${t.cantidad}` : ""}
                      </span>
                      <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                        <span className="log-row-cost">costo {fmt(cost)}</span>
                        <span className="log-row-sale">{fmt(t.monto_total)}</span>
                        <span className="log-row-margin">+{fmt(margin)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════ COMPRAS TAB ════════════════ */}
      {tab === "compras" && (
        <div className="page-content">

          <p className="card-label" style={{ marginBottom: 0 }}>Insumos recurrentes</p>

          <div className="grid-2">
            {/* Compras especiales (productos.especial = 1): se escribe cuanto se gasto y cuantas unidades trajo */}
            {especiales.map(e => (
              <button key={e.clave} className="purchase-btn purchase-btn-pan-batch"
                style={e.fondo && e.acento
                  ? { background: e.fondo, borderColor: `color-mix(in srgb, ${e.acento} 25%, transparent)` }
                  : undefined}
                onClick={() => abrirLote(e)}>
                <span className="purchase-btn-emoji">{e.emoji}</span>
                <div className="purchase-btn-pan-batch-info">
                  <span className="purchase-btn-pan-batch-title">{e.nombre}</span>
                  <span className="purchase-btn-pan-batch-sub">
                    stock {e.stock}
                    {e.rendimiento_compra ? ` · última: ${e.rendimiento_compra} por ${fmt(e.precio)}` : ""}
                  </span>
                </div>
                <span className="purchase-btn-pan-batch-arrow">›</span>
              </button>
            ))}

            {/* Insumos de compra (vienen de la base — agregar uno nuevo en
                la tabla `productos` con tipo='compra' lo hace aparecer aquí
                automáticamente, sin tocar este archivo) */}
            {insumosCompra.map(p => (
              <button key={p.clave} className="purchase-btn"
                style={p.fondo && p.acento
                  ? { background: p.fondo, borderColor: `color-mix(in srgb, ${p.acento} 25%, transparent)` }
                  : undefined}
                onClick={() => handlePurchase(p.clave, p.precio, p.emoji)}>
                <span className="purchase-btn-emoji">{p.emoji}</span>
                <span className="purchase-btn-label" style={p.acento ? { color: p.acento } : undefined}>{p.nombre}</span>
                <span className="purchase-btn-price">−{fmt(p.precio)}</span>
              </button>
            ))}
          </div>

          {/* Inventory snapshot */}
          {inventario.length > 0 && (
            <div className="card">
              <p className="card-label">Inventario actual</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                {inventario.map(i => (
                  <div key={i.clave} className="log-row">
                    <span className="log-row-name">{i.emoji} {i.nombre}</span>
                    <span style={{
                      color: i.stock_actual <= i.stock_minimo ? "var(--color-red)" : "var(--color-text-soft)",
                      fontWeight: 700, fontSize: "0.8rem"
                    }}>
                      {i.stock_actual}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Custom numpad */}
          <div className="card">
            <p className="card-label">Otro gasto</p>
            <NumPad value={customAmount} onChange={setCustom} onConfirm={handleCustomPurchase} />
          </div>

          {/* Purchase log */}
          {comprasHoy.length > 0 && (
            <div className="card">
              <p className="card-label">Compras del día</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", maxHeight: "6rem", overflowY: "auto" }}>
                {comprasHoy.map((t) => (
                  <div key={t.id} className="log-row">
                    <span className="log-row-name">{t.descripcion ?? t.producto}</span>
                    <span style={{ color: "var(--color-red)", fontWeight: 700, fontSize: "0.8rem" }}>
                      −{fmt(t.monto_total)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════ MODAL DE COMPRA ESPECIAL (pan, pastel...) ════════════════ */}
      {loteSel && (
        <div className="pan-modal-backdrop" onClick={cerrarLote}>
          <div className="pan-modal" onClick={e => e.stopPropagation()}>
            <p className="pan-modal-title">{loteSel.emoji} {loteSel.nombre}</p>

            <label className="lote-field">
              <span className="pill-group-label">¿Cuánto gastaste?</span>
              <input className="lote-input" inputMode="numeric" placeholder="$0" autoFocus
                value={loteGasto ? `$${parseInt(loteGasto, 10).toLocaleString("es-CL")}` : ""}
                onChange={e => setLoteGasto(soloDigitos(e.target.value))} />
            </label>

            <label className="lote-field">
              <span className="pill-group-label">¿Cuántas unidades trajo?</span>
              <input className="lote-input" inputMode="numeric" placeholder="0"
                value={loteCant}
                onChange={e => setLoteCant(soloDigitos(e.target.value))} />
            </label>

            <div className="pan-cost-preview">
              <span className="pan-cost-preview-label">Costo por unidad (estimado)</span>
              <span className="pan-cost-preview-value">
                {gastoNum > 0 && cantNum > 0 ? `${fmt(Math.round(gastoNum / cantNum))} c/u` : "-"}
              </span>
            </div>

            <button className="pan-confirm-btn" disabled={gastoNum <= 0 || cantNum <= 0} onClick={handleLote}>
              ✓ Registrar {cantNum > 0 ? cantNum : ""} por {fmt(gastoNum)}
            </button>
            <button className="pan-cancel-btn" onClick={cerrarLote}>Cancelar</button>
          </div>
        </div>
      )}

      {/* ════════════════ ESTADÍSTICAS (botón del reloj) ════════════════ */}
      {showStats && <Estadisticas onClose={() => setShowStats(false)} />}

      {/* ════════════════ END OF DAY MODAL ════════════════ */}
      {showEnd && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: "2rem", margin: "0 0 0.25rem" }}>📊</p>
              <h2 className="modal-title">Liquidación del Día</h2>
              <p className="modal-subtitle">{dateStr}</p>
            </div>

            <div className="liq-surface">
              <LiqRow emoji="💰" label="Ventas totales"    value={fmt(totalSales)}    color="var(--color-amber)" />
              <LiqRow emoji="🛒" label="Compras realizadas" value={`−${fmt(totalPurchases)}`} color="var(--color-red)" />
              <hr className="liq-divider" />
              <LiqRow emoji="📈" label="Ganancia del día"  value={fmt(gananciaHoy)}
                color={gananciaHoy >= 0 ? "var(--color-green)" : "var(--color-red)"} />

              {carryDebt > 0 && (
                <>
                  <LiqRow emoji="⚠" label="Deuda anterior"  value={`−${fmt(carryDebt)}`} color="var(--color-red)" />
                  <hr className="liq-divider" />
                  <LiqRow emoji="✅" label="BALANCE REAL" value={fmt(balanceReal)}
                    color={balanceReal >= 0 ? "var(--color-green)" : "var(--color-red)"} large />
                </>
              )}

              {carryDebt === 0 && (
                <>
                  <hr className="liq-divider" />
                  <LiqRow emoji="✅" label="GANANCIA NETA" value={fmt(gananciaHoy)}
                    color={gananciaHoy >= 0 ? "var(--color-green)" : "var(--color-red)"} large />
                </>
              )}
            </div>

            {totalCosts > 0 && (
              <p style={{ fontSize: "0.7rem", color: "var(--color-text-faint)", textAlign: "center", margin: "0.25rem 0 0" }}>
                Costo estimado de insumos usados hoy: {fmt(totalCosts)} (referencial, ya incluido dentro de tus compras)
              </p>
            )}

            {balanceReal < 0 && (
              <div className="debt-note">
                ⚠ Quedarás con una deuda de {fmt(Math.abs(balanceReal))} que se arrastrará al día siguiente
                hasta ser cubierta con ganancias.
              </div>
            )}

            {balanceReal >= 0 && carryDebt > 0 && (
              <div style={{ background: "#dcfce7", border: "1px solid #86efac", borderRadius: "0.75rem",
                padding: "0.65rem 0.85rem", fontSize: "0.72rem", color: "var(--color-green)", fontWeight: 600 }}>
                ✅ ¡Deuda saldada! La deuda anterior de {fmt(carryDebt)} quedó cubierta.
              </div>
            )}

            <div className="modal-btn-row">
              <button className="modal-btn modal-btn-ghost" onClick={() => setShowEnd(false)}>
                Seguir vendiendo
              </button>
              <button className="modal-btn modal-btn-confirm" onClick={handleNewDay}>
                {balanceReal < 0 ? "Cerrar (con deuda)" : "Nueva jornada"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════ BOTÓN LATERAL + PANEL PARA BORRAR MOVIMIENTOS ════════════════ */}
      <button className="edit-fab" onClick={() => setShowEdit(true)} aria-label="Editar ventas y compras">
        <span className="edit-fab-icon">✎</span>
        <span className="edit-fab-text">Editar</span>
      </button>

      {showEdit && (
        <div className="drawer-backdrop" onClick={closeEdit}>
          <aside className="drawer" onClick={e => e.stopPropagation()}>
            <div className="drawer-head">
              <p className="drawer-title">Movimientos de la jornada</p>
              <button className="drawer-close" onClick={closeEdit} aria-label="Cerrar">✕</button>
            </div>

            <div className="drawer-tabs">
              <button className={`drawer-tab ${editTab === "ventas" ? "active" : ""}`}
                onClick={() => { setEditTab("ventas"); setConfirmDel(null); }}>
                Ventas ({ventasHoy.length})
              </button>
              <button className={`drawer-tab ${editTab === "compras" ? "active" : ""}`}
                onClick={() => { setEditTab("compras"); setConfirmDel(null); }}>
                Compras ({comprasHoy.length})
              </button>
            </div>

            <div className="drawer-list">
              {editTab === "ventas" && ventasHoy.length === 0 && (
                <p className="drawer-empty">No hay ventas en esta jornada.</p>
              )}
              {editTab === "compras" && comprasHoy.length === 0 && (
                <p className="drawer-empty">No hay compras en esta jornada.</p>
              )}

              {editTab === "ventas" && ventasHoy.map(v => (
                <MovRow key={`venta-${v.id}`}
                  emoji={v.emoji}
                  titulo={`${v.producto}${v.cantidad > 1 ? ` ×${v.cantidad}` : ""}`}
                  monto={`+${fmt(v.monto_total)}`}
                  positivo
                  confirmando={confirmDel === `venta-${v.id}`}
                  onAsk={() => setConfirmDel(`venta-${v.id}`)}
                  onCancel={() => setConfirmDel(null)}
                  onConfirm={() => handleAnular("venta", v.id)} />
              ))}

              {editTab === "compras" && comprasHoy.map(c => (
                <MovRow key={`compra-${c.id}`}
                  emoji={c.emoji ?? "💸"}
                  titulo={c.descripcion ?? c.producto ?? "Compra"}
                  monto={`−${fmt(c.monto_total)}`}
                  positivo={false}
                  confirmando={confirmDel === `compra-${c.id}`}
                  onAsk={() => setConfirmDel(`compra-${c.id}`)}
                  onCancel={() => setConfirmDel(null)}
                  onConfirm={() => handleAnular("compra", c.id)} />
              ))}
            </div>

            <p className="drawer-note">
              Al borrar, el stock vuelve a como estaba antes. Solo se pueden borrar movimientos de la jornada actual.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MovRow({ emoji, titulo, monto, positivo, confirmando, onAsk, onCancel, onConfirm }: {
  emoji: string; titulo: string; monto: string; positivo: boolean;
  confirmando: boolean; onAsk: () => void; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <div className={`mov-row ${confirmando ? "confirming" : ""}`}>
      <span className="mov-row-emoji">{emoji}</span>
      <div className="mov-row-info">
        <span className="mov-row-title">{titulo}</span>
        <span className="mov-row-amount" style={{ color: positivo ? "var(--color-green)" : "var(--color-red)" }}>{monto}</span>
      </div>
      {confirmando ? (
        <div className="mov-row-confirm">
          <button className="mov-btn mov-btn-yes" onClick={onConfirm}>Borrar</button>
          <button className="mov-btn mov-btn-no" onClick={onCancel}>No</button>
        </div>
      ) : (
        <button className="mov-row-trash" onClick={onAsk} aria-label="Borrar">🗑</button>
      )}
    </div>
  );
}

function ProductBtn({ item, multiplier, unitCost, onTap }: {
  item: ProductoApi; multiplier: string; unitCost: number; onTap: (i: ProductoApi) => void;
}) {
  const qty    = parseInt(multiplier || "1", 10);
  const total  = item.precio * qty;
  const cost   = unitCost * qty;
  const margin = total - cost;
  // Colores vienen de la base (tabla `colores` vía productos.php) — un
  // producto nuevo con color_id asignado se pinta solo, sin CSS por producto.
  const bg     = item.fondo  ?? DEFAULT_COLORS.bg;
  const accent = item.acento ?? DEFAULT_COLORS.accent;

  return (
    <button
      className="product-btn"
      style={{ background: bg, borderColor: `color-mix(in srgb, ${accent} 18%, transparent)` }}
      onClick={() => onTap(item)}
    >
      <span className="product-btn-emoji">{item.emoji}</span>
      <span className="product-btn-name">{item.nombre}</span>
      <span className="product-btn-price" style={{ color: accent }}>
        {qty > 1 ? `${fmt(total)} ×${qty}` : fmt(item.precio)}
      </span>
      <span className="product-btn-cost">
        costo {fmt(cost)} · +{fmt(margin)}
      </span>
    </button>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div>
      <p className="stat-label">{label}</p>
      <p className="stat-value" style={{ color }}>{value}</p>
    </div>
  );
}

function LiqRow({ emoji, label, value, color, large }: {
  emoji: string; label: string; value: string; color: string; large?: boolean;
}) {
  return (
    <div className="liq-row">
      <span className={`liq-row-label${large ? " large" : ""}`}>{emoji} {label}</span>
      <span className={`liq-row-value${large ? " large" : ""}`} style={{ color }}>{value}</span>
    </div>
  );
}

function NumPad({ value, onChange, onConfirm }: {
  value: string; onChange: (v: string) => void; onConfirm: () => void;
}) {
  const keys = ["1","2","3","4","5","6","7","8","9","000","0","⌫"];
  const press = (k: string) => {
    if (k === "⌫") onChange(value.slice(0, -1));
    else if (value.length < 7) onChange(value + k);
  };
  const display = value ? `$${parseInt(value).toLocaleString("es-CL")}` : "$0";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
      <div className={`numpad-display ${!value ? "empty" : ""}`}>{display}</div>
      <div className="numpad-grid">
        {keys.map(k => (
          <button key={k} className="numpad-key" onClick={() => press(k)}>{k}</button>
        ))}
      </div>
      <button className="numpad-confirm" disabled={!value} onClick={onConfirm}>
        ➕ Registrar gasto
      </button>
    </div>
  );
}

// ─── Estadísticas ─────────────────────────────────────────────────────────────
interface Jornada {
  id: number; fecha: string; total_ventas: number; total_compras: number;
  ganancia_dia: number; balance_real: number; deuda_resultante: number;
}
interface ProdStat { clave: string; nombre: string; emoji: string; unidades: number; ingresos: number; }
interface EstadResp {
  mes: string;
  meses: string[];
  resumen: {
    jornadas: number; ventas: number; compras: number; ganancia: number; margen_pct: number;
    promedio_ventas: number; promedio_ganancia: number; jornadas_perdida: number;
    mejor: { fecha: string; ganancia: number } | null;
    peor:  { fecha: string; ganancia: number } | null;
  };
  jornadas: Jornada[];
  productos: ProdStat[];
  historico: { jornadas: number; ventas: number; compras: number; ganancia: number };
}

const nombreMes = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const t = new Date(y, mo - 1, 1).toLocaleDateString("es-CO", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const fechaCorta = (f: string) => {
  const [y, mo, d] = f.split("-").map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString("es-CO", { weekday: "short", day: "numeric", month: "short" });
};
const colorSigno = (n: number) => (n >= 0 ? "var(--color-green)" : "var(--color-red)");

function Estadisticas({ onClose }: { onClose: () => void }) {
  const [mes, setMes]         = useState<string | null>(null);
  const [data, setData]       = useState<EstadResp | null>(null);
  const [cargando, setCargando] = useState(true);
  const [err, setErr]         = useState<string | null>(null);
  const [orden, setOrden]     = useState<"menos" | "mas">("menos");

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    setErr(null);
    apiPost<EstadResp>("estadisticas.php", mes ? { mes } : {})
      .then(d => { if (vivo) setData(d); })
      .catch(e => { if (vivo) setErr(e instanceof Error ? e.message : "Error al cargar"); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [mes]);

  const idx = data ? data.meses.indexOf(data.mes) : -1;
  const hayAnterior = !!data && idx >= 0 && idx < data.meses.length - 1;
  const haySiguiente = !!data && idx > 0;
  const irMes = (delta: number) => { if (data) setMes(data.meses[idx + delta]); };

  const productos = data ? (orden === "menos" ? data.productos : [...data.productos].reverse()) : [];
  const maxUnid = data ? Math.max(1, ...data.productos.map(p => p.unidades)) : 1;
  const maxGan  = data ? Math.max(1, ...data.jornadas.map(j => Math.abs(j.ganancia_dia))) : 1;
  const r = data?.resumen;

  return (
    <div className="stats-screen">
      <div className="stats-head">
        <p className="stats-title">📊 Estadísticas</p>
        <button className="drawer-close" onClick={onClose} aria-label="Cerrar">✕</button>
      </div>

      {err && <p className="stats-empty" style={{ color: "var(--color-red)" }}>⚠ {err}</p>}

      {data && (
        <>
          <div className="stats-month">
            <button className="stats-month-btn" disabled={!hayAnterior} onClick={() => irMes(1)}>‹</button>
            <span className="stats-month-label">{nombreMes(data.mes)}</span>
            <button className="stats-month-btn" disabled={!haySiguiente} onClick={() => irMes(-1)}>›</button>
          </div>

          <div className="stats-cards">
            <div className="stats-card">
              <span className="stats-card-label">Ventas</span>
              <span className="stats-card-value" style={{ color: "var(--color-amber)" }}>{fmt(r!.ventas)}</span>
            </div>
            <div className="stats-card">
              <span className="stats-card-label">Compras</span>
              <span className="stats-card-value" style={{ color: "var(--color-red)" }}>{fmt(r!.compras)}</span>
            </div>
            <div className="stats-card">
              <span className="stats-card-label">Ganancia</span>
              <span className="stats-card-value" style={{ color: colorSigno(r!.ganancia) }}>{fmt(r!.ganancia)}</span>
            </div>
            <div className="stats-card">
              <span className="stats-card-label">Margen</span>
              <span className="stats-card-value" style={{ color: colorSigno(r!.margen_pct) }}>
                {String(r!.margen_pct).replace(".", ",")}%
              </span>
            </div>
          </div>

          {r!.jornadas > 0 && (
            <div className="stats-section">
              <p className="stats-line">
                {r!.jornadas} jornada{r!.jornadas === 1 ? "" : "s"} · promedio {fmt(r!.promedio_ventas)} en ventas y{" "}
                <b style={{ color: colorSigno(r!.promedio_ganancia) }}>{fmt(r!.promedio_ganancia)}</b> de ganancia
              </p>
              {r!.mejor && r!.peor && (
                <p className="stats-line">
                  Mejor: {fechaCorta(r!.mejor.fecha)} ({fmt(r!.mejor.ganancia)}) · Peor: {fechaCorta(r!.peor.fecha)} ({fmt(r!.peor.ganancia)})
                  {r!.jornadas_perdida > 0 ? ` · ${r!.jornadas_perdida} en pérdida` : ""}
                </p>
              )}
            </div>
          )}

          <div className="stats-section">
            <p className="stats-section-title">Ganancias por jornada</p>
            {data.jornadas.length === 0 ? (
              <p className="stats-empty">No hay jornadas cerradas en este mes.</p>
            ) : (
              <div className="stats-table">
                <div className="stats-row stats-row-head">
                  <span>Día</span><span>Ventas</span><span>Compras</span><span>Ganancia</span>
                </div>
                {data.jornadas.map(j => (
                  <div key={j.id} className="stats-row-wrap">
                    <div className="stats-row">
                      <span>{fechaCorta(j.fecha)}</span>
                      <span>{fmt(j.total_ventas)}</span>
                      <span>{fmt(j.total_compras)}</span>
                      <span style={{ color: colorSigno(j.ganancia_dia), fontWeight: 800 }}>{fmt(j.ganancia_dia)}</span>
                    </div>
                    <div className="stats-bar">
                      <i style={{ width: `${(Math.abs(j.ganancia_dia) / maxGan) * 100}%`, background: colorSigno(j.ganancia_dia) }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="stats-section">
            <p className="stats-section-title">Productos en el mes</p>
            <div className="stats-seg">
              <button className={`stats-seg-btn ${orden === "menos" ? "active" : ""}`} onClick={() => setOrden("menos")}>Menos vendidos</button>
              <button className={`stats-seg-btn ${orden === "mas" ? "active" : ""}`} onClick={() => setOrden("mas")}>Más vendidos</button>
            </div>
            <div className="stats-table">
              <div className="stats-row stats-row-prod stats-row-head">
                <span>Producto</span><span>Unid.</span><span>Ingresos</span>
              </div>
              {productos.map(p => (
                <div key={p.clave} className="stats-row-wrap">
                  <div className="stats-row stats-row-prod">
                    <span>{p.emoji} {p.nombre}</span>
                    <span style={{ fontWeight: 800, color: p.unidades === 0 ? "var(--color-red)" : undefined }}>{p.unidades}</span>
                    <span>{fmt(p.ingresos)}</span>
                  </div>
                  <div className="stats-bar">
                    <i style={{ width: `${(p.unidades / maxUnid) * 100}%`, background: "var(--color-amber)" }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="stats-note">
            Las ganancias cuentan solo jornadas cerradas. Los productos incluyen también las ventas de la jornada en curso.
            Histórico: {data.historico.jornadas} jornadas, ganancia {fmt(data.historico.ganancia)}.
          </p>
        </>
      )}

      {cargando && !data && <p className="stats-empty">Cargando…</p>}
    </div>
  );
}
