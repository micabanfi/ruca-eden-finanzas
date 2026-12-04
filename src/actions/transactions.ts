"use server";

import { revalidatePath } from "next/cache";
import { writeAction } from "@/lib/db";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

function revalidate() {
  revalidatePath("/ingresos-egresos");
  revalidatePath("/pagos-fijos");
  revalidatePath("/resumen");
}

/** Cancela un egreso (soft-delete, regla de Mimi: nunca borrar). Deja de sumar
 *  en todos lados (saldo Santander, deudas, vistas v_) y se ve en "Egresos
 *  cancelados" con Restaurar. */
export async function cancelEgreso(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE transactions SET cancelled_at = now()
               WHERE id = ${id} AND kind = 'egreso' AND cancelled_at IS NULL`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

export async function restoreEgreso(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE transactions SET cancelled_at = NULL WHERE id = ${id} AND kind = 'egreso'`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

export async function addEgreso(
  formData: FormData,
): Promise<ActionResult & { id?: string }> {
  const date = String(formData.get("date") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const amountArs = Number(formData.get("amount_ars"));
  const blueRate = Number(formData.get("blue_rate"));
  const category = String(formData.get("category") ?? "").trim();
  const paymentMethod = String(formData.get("payment_method") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (!date) return { ok: false, error: "Falta la fecha" };
  if (!Number.isFinite(amountArs) || amountArs <= 0)
    return { ok: false, error: "Precio ARS inválido" };
  if (!Number.isFinite(blueRate) || blueRate <= 0)
    return { ok: false, error: "Valor blue inválido" };
  if (!category) return { ok: false, error: "Falta el tipo de pago" };

  const amountUsd = amountArs / blueRate;
  let newId: string | undefined;
  const res = await writeAction(async (db) => {
    const [row] = await db<{ id: string }[]>`
      INSERT INTO transactions
        (kind, date, description, amount_ars, amount_usd, blue_rate,
         category_raw, category, payment_method_raw, payment_method, notes, source_sheet)
      VALUES ('egreso', ${date}, ${description || null}, ${amountArs}, ${amountUsd},
              ${blueRate}, ${category}, ${category}, ${paymentMethod || null},
              ${paymentMethod || null}, ${notes || null}, 'app')
      RETURNING id::text AS id`;
    newId = row?.id;
  });
  if (!res.ok) return res;
  revalidate();
  return { ok: true, id: newId };
}

// --- inline cell editing (egresos) ------------------------------------------

const TX_TEXT_FIELDS = new Set(["description", "payment_method", "category", "notes"]);
const TX_NUM_FIELDS = new Set(["amount_ars", "blue_rate"]);
const TX_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Edita una celda de un egreso. El precio blue (amount_usd) se recalcula solo
 *  cuando cambia el precio en ARS o el valor del dólar blue, como en la planilla
 *  (amount_usd = amount_ars / blue_rate). */
export async function updateTransaction(
  id: string,
  field: string,
  value: string,
): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const v = value.trim();

  if (field === "date") {
    if (!TX_DATE_RE.test(v)) return { ok: false, error: "Fecha inválida" };
    const res = await writeAction(
      (db) => db`UPDATE transactions SET date = ${v} WHERE id = ${id}`,
    );
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  // cuándo entró la plata de una seña/resto (vacío = sin dato)
  if (field === "paid_on") {
    if (v && !TX_DATE_RE.test(v)) return { ok: false, error: "Fecha inválida" };
    const res = await writeAction(
      (db) => db`UPDATE transactions SET paid_on = ${v || null} WHERE id = ${id}`,
    );
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  // quién tiene la plata de un ingreso (editable desde Ingresos Inquilinos)
  if (field === "holder") {
    const res = await writeAction(
      (db) => db`UPDATE transactions SET holder = ${v || null} WHERE id = ${id}`,
    );
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  // precio en USD de un ingreso. Si el ingreso es nativo en pesos y tiene blue,
  // se mantiene amount_ars consistente (ars = usd * blue).
  if (field === "amount_usd") {
    const num = Number(v);
    if (!Number.isFinite(num) || num <= 0) return { ok: false, error: "Precio inválido" };
    const res = await writeAction(async (db) => {
      const [t] = await db<{ currency: string | null; blue_rate: string | null }[]>`
        SELECT currency, blue_rate FROM transactions WHERE id = ${id}`;
      if (!t) throw new Error("Ingreso no encontrado");
      const blue = t.blue_rate === null ? null : Number(t.blue_rate);
      if (t.currency === "ARS" && blue && blue > 0) {
        await db`UPDATE transactions SET amount_usd = ${num}, amount_ars = ${num * blue} WHERE id = ${id}`;
      } else {
        await db`UPDATE transactions SET amount_usd = ${num} WHERE id = ${id}`;
      }
    });
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  // texto libre: category y payment_method espejan su columna *_raw
  if (TX_TEXT_FIELDS.has(field)) {
    const res = await writeAction((db) => {
      if (field === "category") {
        return db`UPDATE transactions
                  SET category = ${v || null}, category_raw = ${v || null}
                  WHERE id = ${id}`;
      }
      if (field === "payment_method") {
        return db`UPDATE transactions
                  SET payment_method = ${v || null}, payment_method_raw = ${v || null}
                  WHERE id = ${id}`;
      }
      // nota libre: el "por qué" del movimiento (ej. "devolví 1455 por el robo")
      if (field === "notes") {
        return db`UPDATE transactions SET notes = ${v || null} WHERE id = ${id}`;
      }
      return db`UPDATE transactions SET description = ${v || null} WHERE id = ${id}`;
    });
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  // numéricos: recalcular el precio blue (USD) a partir de ARS y dólar blue
  if (TX_NUM_FIELDS.has(field)) {
    const num = Number(v);
    if (!Number.isFinite(num) || num <= 0)
      return { ok: false, error: field === "amount_ars" ? "Precio inválido" : "Valor blue inválido" };
    const res = await writeAction(async (db) => {
      const [t] = await db<{ amount_ars: string | null; blue_rate: string | null }[]>`
        SELECT amount_ars, blue_rate FROM transactions WHERE id = ${id}`;
      if (!t) throw new Error("Egreso no encontrado");
      const ars = field === "amount_ars" ? num : t.amount_ars === null ? null : Number(t.amount_ars);
      const blue = field === "blue_rate" ? num : t.blue_rate === null ? null : Number(t.blue_rate);
      const usd = ars !== null && blue && blue > 0 ? ars / blue : null;
      await db`
        UPDATE transactions
        SET amount_ars = ${ars}, blue_rate = ${blue}, amount_usd = ${usd}
        WHERE id = ${id}`;
    });
    if (!res.ok) return res;
    revalidate();
    return { ok: true };
  }

  return { ok: false, error: `Campo no editable: ${field}` };
}

export async function addIngreso(formData: FormData): Promise<ActionResult> {
  const date = String(formData.get("date") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const paymentMethod = String(formData.get("payment_method") ?? "").trim();
  const holder = String(formData.get("holder") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  // Moneda nativa: USD (precio en USD) o ARS (pesos reales + blue → USD-equiv).
  const currency = String(formData.get("currency") ?? "USD").trim() === "ARS" ? "ARS" : "USD";

  if (!date) return { ok: false, error: "Falta la fecha" };

  let amountUsd: number;
  let amountArs: number | null = null;
  let blueRate: number | null = null;
  if (currency === "ARS") {
    amountArs = Number(formData.get("amount_ars"));
    blueRate = Number(formData.get("blue_rate"));
    if (!Number.isFinite(amountArs) || amountArs <= 0)
      return { ok: false, error: "Precio en pesos inválido" };
    if (!Number.isFinite(blueRate) || blueRate <= 0)
      return { ok: false, error: "Valor blue inválido" };
    amountUsd = amountArs / blueRate;
  } else {
    amountUsd = Number(formData.get("amount_usd"));
    if (!Number.isFinite(amountUsd) || amountUsd <= 0)
      return { ok: false, error: "Precio USD inválido" };
  }

  const res = await writeAction(
    (db) => db`
      INSERT INTO transactions
        (kind, date, description, amount_usd, amount_ars, blue_rate, currency,
         payment_method_raw, payment_method, holder, notes, source_sheet)
      VALUES ('ingreso', ${date}, ${description || null}, ${amountUsd}, ${amountArs},
              ${blueRate}, ${currency}, ${paymentMethod || null}, ${paymentMethod || null},
              ${holder || null}, ${notes || null}, 'app')`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}
