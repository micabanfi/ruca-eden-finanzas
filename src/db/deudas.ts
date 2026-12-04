import { sql } from "@/lib/db";

// Métodos de pago de EGRESOS, agrupados. El texto es libre (planilla vieja), así
// que se normaliza por regex. El orden importa: "carlos (via mica mp)" es Carlos,
// "amex carlos" es Carlos Amex. Carlos y Carlos Amex son distintos (Mimi
// 2026-12-03): Amex es la tarjeta; "Carlos" son cosas que él paga por otro lado.
const BUCKET = sql`
  CASE
    WHEN payment_method IS NULL OR btrim(payment_method) = '' THEN 'Sin dato'
    WHEN payment_method ~* 'amex|amez' THEN 'Carlos Amex'
    WHEN payment_method ~* 'carlos' THEN 'Carlos'
    WHEN payment_method ~* '^\\s*\\(?alquileres\\)?\\s*$' THEN 'Alquileres (Santander)'
    WHEN payment_method ~* 'santander tc' THEN 'Santander TC'
    WHEN payment_method ~* 'mica(ela)? mp' THEN 'Micaela MP'
    WHEN payment_method ~* 'mica' THEN 'Micaela (otras)'
    WHEN payment_method ~* 'cash|usd|\\$\\$|efectivo' THEN 'Cash'
    ELSE 'Otros'
  END`;

export interface MetodoEgreso {
  year: number;
  metodo: string;
  usd: number;
  n: number;
}

/** Egresos por método de pago y por año (todos los años). */
export async function getEgresosPorMetodo(): Promise<MetodoEgreso[]> {
  const rows = await sql<{ year: string; metodo: string; usd: string; n: string }[]>`
    SELECT extract(year FROM date)::int AS year, ${BUCKET} AS metodo,
           ROUND(SUM(amount_usd), 2) AS usd, COUNT(*) AS n
    FROM transactions
    WHERE kind = 'egreso' AND cancelled_at IS NULL AND amount_usd IS NOT NULL
    GROUP BY 1, 2 ORDER BY 1, 3 DESC`;
  return rows.map((r) => ({ year: Number(r.year), metodo: r.metodo, usd: Number(r.usd), n: Number(r.n) }));
}

export interface CarlosAnio {
  year: number;
  /** todo lo que le llegó: cobros con Lo tiene = Carlos + entregas a Carlos */
  recibio: number;
  pago_carlos: number;
  pago_amex: number;
}

/** Plata de Carlos por año: lo que recibió vs. lo que pagó (Carlos y Amex). */
export async function getCarlosPorAnio(): Promise<CarlosAnio[]> {
  const rows = await sql<{ year: string; recibio: string; pago_carlos: string; pago_amex: string }[]>`
    WITH rec AS (
      SELECT extract(year FROM date)::int AS y, COALESCE(amount_usd, 0) AS usd
      FROM transactions WHERE kind = 'ingreso' AND holder = 'Carlos'
      UNION ALL
      SELECT extract(year FROM date)::int, COALESCE(amount_usd, 0)
      FROM entregas WHERE cancelled_at IS NULL AND to_holder = 'Carlos'
    ), pag AS (
      SELECT extract(year FROM date)::int AS y, ${BUCKET} AS b, COALESCE(amount_usd, 0) AS usd
      FROM transactions WHERE kind = 'egreso' AND cancelled_at IS NULL
    ), ys AS (SELECT y FROM rec UNION SELECT y FROM pag WHERE b IN ('Carlos', 'Carlos Amex'))
    SELECT ys.y AS year,
           ROUND(COALESCE((SELECT SUM(usd) FROM rec WHERE rec.y = ys.y), 0), 2) AS recibio,
           ROUND(COALESCE((SELECT SUM(usd) FROM pag WHERE pag.y = ys.y AND b = 'Carlos'), 0), 2) AS pago_carlos,
           ROUND(COALESCE((SELECT SUM(usd) FROM pag WHERE pag.y = ys.y AND b = 'Carlos Amex'), 0), 2) AS pago_amex
    FROM ys ORDER BY 1`;
  return rows.map((r) => ({
    year: Number(r.year),
    recibio: Number(r.recibio),
    pago_carlos: Number(r.pago_carlos),
    pago_amex: Number(r.pago_amex),
  }));
}

export interface DeudaMica {
  saldo_inicial: number;
  saldo_fecha: string | null;
  /** gastos pagados con Micaela MP después del saldo inicial */
  gastos_mp: number;
  gastos_mp_n: number;
  pagos: number;
  total: number;
}

/** Lo que el negocio le debe a Mica: "Pagar Micaela" de la planilla (saldo
 *  inicial) + gastos con Micaela MP posteriores − lo que se le devolvió. */
export async function getDeudaMica(): Promise<DeudaMica> {
  const [r] = await sql<{ si: string | null; sf: string | null; mp: string; n: string; pagos: string }[]>`
    WITH si AS (
      SELECT amount_usd, date FROM deudas
      WHERE persona = 'Mica' AND kind = 'saldo_inicial' AND cancelled_at IS NULL
      ORDER BY id DESC LIMIT 1
    )
    SELECT (SELECT amount_usd FROM si) AS si,
           (SELECT to_char(date, 'YYYY-MM-DD') FROM si) AS sf,
           COALESCE((SELECT SUM(amount_usd) FROM transactions
                     WHERE kind = 'egreso' AND cancelled_at IS NULL AND payment_method ~* 'mica(ela)? mp'
                       AND payment_method !~* 'carlos'
                       AND date > COALESCE((SELECT date FROM si), DATE '1900-01-01')), 0) AS mp,
           (SELECT COUNT(*) FROM transactions
             WHERE kind = 'egreso' AND cancelled_at IS NULL AND payment_method ~* 'mica(ela)? mp'
               AND payment_method !~* 'carlos'
               AND date > COALESCE((SELECT date FROM si), DATE '1900-01-01')) AS n,
           COALESCE((SELECT SUM(amount_usd) FROM deudas
                     WHERE persona = 'Mica' AND kind = 'pago' AND cancelled_at IS NULL), 0) AS pagos`;
  const si = Number(r?.si ?? 0);
  const mp = Number(r?.mp ?? 0);
  const pagos = Number(r?.pagos ?? 0);
  return {
    saldo_inicial: si,
    saldo_fecha: r?.sf ?? null,
    gastos_mp: mp,
    gastos_mp_n: Number(r?.n ?? 0),
    pagos,
    total: si + mp - pagos,
  };
}

export interface PagoDeuda {
  id: string;
  persona: string;
  date: string;
  amount_usd: string;
  notes: string | null;
}

/** Pagos registrados a Mica / Carlos (activos), para el historial. */
export async function getPagosDeuda(): Promise<PagoDeuda[]> {
  return sql<PagoDeuda[]>`
    SELECT id::text, persona, to_char(date, 'YYYY-MM-DD') AS date, amount_usd, notes
    FROM deudas WHERE kind = 'pago' AND cancelled_at IS NULL
    ORDER BY date DESC, id DESC LIMIT 20`;
}

/** Total de pagos registrados a Carlos (restan de lo que se le debe). */
export async function getPagosCarlos(): Promise<number> {
  const [r] = await sql<{ s: string }[]>`
    SELECT COALESCE(SUM(amount_usd), 0) AS s FROM deudas
    WHERE persona = 'Carlos' AND kind = 'pago' AND cancelled_at IS NULL`;
  return Number(r?.s ?? 0);
}
