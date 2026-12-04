import { sql } from "@/lib/db";

// La cuenta Santander (débito) es el método de pago "Alquileres" — misma cuenta
// (confirmado por Mimi 2026-07-06). Sus egresos descuentan del saldo.
//
// ⚠️ "Santander TC" (tarjeta de CRÉDITO) NO entra acá (Mimi 2026-07-27): comprar
// con la tarjeta no saca plata de la cuenta ese día; sale cuando se paga el
// resumen, que se carga como "Mov. manual" de egreso. Antes se incluía con
// ILIKE '%santander%' y el saldo quedaba de menos.
//
// Match exacto (no substring): hay métodos históricos tipo "cash nati alquileres"
// o "cash aline alquileres" que son CASH, no la cuenta, y no deben descontar.
const CUENTA_METHOD = sql`lower(btrim(payment_method)) = 'alquileres'`;

/** Saldo de la cuenta Santander, en sus dos monedas.
 *  Regla de Mimi (2026-07-06): "el número que yo pongo manda". El saldo inicial
 *  es la plata REAL a su fecha; solo se le suman/restan movimientos POSTERIORES
 *  a esa fecha (los gastos viejos no lo tocan → no hay doble contabilidad).
 *  Combina, siempre posterior al saldo inicial:
 *   - cuenta_movimientos activos (ingreso/egreso manual / compra-venta)
 *   - (cobros y señas que llegan a la cuenta: NO suman solos; aparecen en
 *     "Movimientos para aceptar" y al aceptarlos se vuelven un cuenta_movimiento,
 *     regla de Mimi 2026-12-03)
 *   - egresos con método "Alquileres" = cuenta débito (restan; pesos).
 *     La tarjeta de crédito ("Santander TC") NO: impacta al pagar el resumen. */
export interface CuentaSaldo {
  saldo_ars: string;
  saldo_usd: string;
}

export async function getCuentaSaldo(): Promise<CuentaSaldo> {
  const [row] = await sql<CuentaSaldo[]>`
    WITH ap AS (
      SELECT date AS ap_date, delta_ars, delta_usd
      FROM cuenta_movimientos
      WHERE account ILIKE 'santander' AND kind = 'apertura' AND cancelled_at IS NULL
      ORDER BY id LIMIT 1
    ), cutoff AS (SELECT COALESCE((SELECT ap_date FROM ap), DATE '1900-01-01') AS d),
    movs AS (
      -- saldo inicial (base a su fecha)
      SELECT delta_ars, delta_usd FROM ap
      UNION ALL
      -- movimientos manuales / compra-venta posteriores al saldo inicial
      SELECT delta_ars, delta_usd
      FROM cuenta_movimientos
      WHERE cancelled_at IS NULL AND account ILIKE 'santander' AND kind <> 'apertura'
        AND date > (SELECT d FROM cutoff)
      UNION ALL
      SELECT -COALESCE(amount_ars, 0), 0
      FROM transactions
      WHERE kind = 'egreso' AND cancelled_at IS NULL AND ${CUENTA_METHOD}
        AND date > (SELECT d FROM cutoff)
    )
    SELECT ROUND(COALESCE(SUM(delta_ars), 0), 2) AS saldo_ars,
           ROUND(COALESCE(SUM(delta_usd), 0), 2) AS saldo_usd
    FROM movs`;
  return row ?? { saldo_ars: "0", saldo_usd: "0" };
}

/** Saldo inicial (apertura) crudo, para precargar el form y NO pisarlo al editar
 *  una sola moneda. Si no hay, devuelve ceros. */
export interface SaldoInicial {
  date: string | null;
  delta_ars: string;
  delta_usd: string;
}

export async function getSaldoInicial(): Promise<SaldoInicial> {
  const [row] = await sql<SaldoInicial[]>`
    SELECT to_char(date, 'YYYY-MM-DD') AS date, delta_ars, delta_usd
    FROM cuenta_movimientos
    WHERE account ILIKE 'santander' AND kind = 'apertura' AND cancelled_at IS NULL
    ORDER BY id LIMIT 1`;
  return row ?? { date: null, delta_ars: "0", delta_usd: "0" };
}

/** Un movimiento de la cuenta para el popup, ordenado por fecha. `id` viene solo
 *  cuando es una fila de cuenta_movimientos (las únicas cancelables/restaurables
 *  desde acá); las señas y egresos derivados se editan en su propia pantalla. */
export interface CuentaMov {
  id: string | null;
  date: string;
  concepto: string;
  delta_ars: string;
  delta_usd: string;
  kind: string;
  source: "cuenta" | "sena" | "egreso";
  cancelled: boolean;
}

export async function getCuentaMovimientos(): Promise<CuentaMov[]> {
  return sql<CuentaMov[]>`
    WITH ap AS (
      SELECT date AS ap_date FROM cuenta_movimientos
      WHERE account ILIKE 'santander' AND kind = 'apertura' AND cancelled_at IS NULL
      ORDER BY id LIMIT 1
    ), cutoff AS (SELECT COALESCE((SELECT ap_date FROM ap), DATE '1900-01-01') AS d)
    SELECT id::text AS id, to_char(date, 'YYYY-MM-DD') AS date,
           COALESCE(NULLIF(description, ''),
                    CASE kind WHEN 'apertura' THEN 'Saldo inicial'
                              WHEN 'fx' THEN 'Compra/venta USD' END,
                    kind) AS concepto,
           delta_ars, delta_usd, kind, 'cuenta' AS source,
           (cancelled_at IS NOT NULL) AS cancelled
    FROM cuenta_movimientos
    WHERE account ILIKE 'santander'
      AND (kind = 'apertura' OR date > (SELECT d FROM cutoff))
    UNION ALL
    SELECT NULL, to_char(date, 'YYYY-MM-DD'),
           'Egreso' || COALESCE(' · ' || description, ''),
           -COALESCE(amount_ars, 0), 0, 'egreso', 'egreso', false
    FROM transactions
    WHERE kind = 'egreso' AND cancelled_at IS NULL AND ${CUENTA_METHOD}
      AND date > (SELECT d FROM cutoff)
    ORDER BY date DESC, id DESC NULLS LAST`;
}

/** Plata que según los cobros/señas entró al Santander y todavía no está en el
 *  saldo: Mimi la acepta (o la marca "ya estaba") a mano. Fuentes:
 *   - ingresos con "Lo tiene: Santander" (o método "Alquileres", viejo) (menos la parte 'sena', que se acepta
 *     desde la reserva para no contarla dos veces)
 *   - señas de reservas con "Cuenta seña" Santander
 *  Sale de la lista cuando hay un cuenta_movimiento activo vinculado o se ignoró.
 *  Sólo posteriores al saldo inicial (lo anterior ya está dentro de ese número). */
export interface CuentaPendiente {
  source: "tx" | "sena";
  id: string;
  date: string;
  concepto: string;
  amount_ars: string;
  amount_usd: string;
  ignored: boolean;
}

export async function getCuentaPendientes(): Promise<CuentaPendiente[]> {
  return sql<CuentaPendiente[]>`
    WITH cutoff AS (
      SELECT COALESCE((SELECT date FROM cuenta_movimientos
                       WHERE account ILIKE 'santander' AND kind = 'apertura'
                         AND cancelled_at IS NULL ORDER BY id LIMIT 1),
                      DATE '1900-01-01') AS d
    )
    SELECT 'tx' AS source, t.id::text AS id,
           to_char(COALESCE(t.paid_on, t.date), 'YYYY-MM-DD') AS date,
           'Cobro · ' || COALESCE(t.description, '') ||
             COALESCE(' (' || t.cabin || ')', '') AS concepto,
           CASE WHEN t.currency = 'ARS' THEN COALESCE(t.amount_ars, 0) ELSE 0 END AS amount_ars,
           CASE WHEN t.currency = 'ARS' THEN 0 ELSE COALESCE(t.amount_usd, 0) END AS amount_usd,
           (t.bank_ignored_at IS NOT NULL) AS ignored
    FROM transactions t
    WHERE t.kind = 'ingreso' AND (t.holder = 'Santander' OR ${CUENTA_METHOD})
      AND t.part IS DISTINCT FROM 'sena'
      AND COALESCE(t.paid_on, t.date) > (SELECT d FROM cutoff)
      AND NOT EXISTS (SELECT 1 FROM cuenta_movimientos m
                      WHERE m.transaction_id = t.id AND m.cancelled_at IS NULL)
    UNION ALL
    SELECT 'sena', r.id::text, to_char(r.checkin, 'YYYY-MM-DD'),
           'Seña · ' || COALESCE(r.guest_name, '') || COALESCE(' (' || r.cabin || ')', ''),
           CASE WHEN r.deposit_currency = 'ARS' THEN COALESCE(r.deposit_ars, 0) ELSE 0 END,
           CASE WHEN r.deposit_currency = 'ARS' THEN 0 ELSE COALESCE(r.deposit_usd, 0) END,
           (r.deposit_bank_ignored_at IS NOT NULL)
    FROM reservations r
    WHERE r.cancelled_at IS NULL AND r.deposit_account ILIKE '%santander%'
      AND (COALESCE(r.deposit_ars, 0) > 0 OR COALESCE(r.deposit_usd, 0) > 0)
      AND r.checkin > (SELECT d FROM cutoff)
      AND NOT EXISTS (SELECT 1 FROM cuenta_movimientos m
                      WHERE m.reservation_id = r.id AND m.cancelled_at IS NULL)
    ORDER BY 3 DESC`;
}
