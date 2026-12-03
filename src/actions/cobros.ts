"use server";

import { revalidatePath } from "next/cache";
import { writeAction } from "@/lib/db";
import type { ActionResult } from "@/actions/transactions";

function revalidate() {
  revalidatePath("/ingresos-egresos");
  revalidatePath("/pagos-fijos");
  revalidatePath("/resumen");
}

/** Método de pago del ingreso de la seña a partir de "Cuenta seña" de la reserva.
 *  A Santander = "Transferencia" y la tiene Santander (ver catalog.ts). */
function senaMethod(account: string | null): string | null {
  if (!account) return null;
  return /santander|alquileres/i.test(account) ? "Transferencia" : account;
}

/** Cobrar una reserva. La fecha del ingreso es SIEMPRE el checkin (así se ve en
 *  Ingresos Inquilinos); cuándo entró la plata va en `paid_on`.
 *  - Si la reserva tiene seña (Alquileres detalle), se crea su ingreso ('sena')
 *    con los datos de la seña, y otro con el resto ('resto') con su propia
 *    moneda, blue, método, quién lo tiene y fecha de pago.
 *  - Sin seña: un solo ingreso. */
export async function cobrarReserva(formData: FormData): Promise<ActionResult> {
  const reservationId = String(formData.get("reservation_id") ?? "");
  const notes = String(formData.get("notes") ?? "").trim();
  const paymentMethod = String(formData.get("payment_method") ?? "").trim();
  const paidOn = String(formData.get("paid_on") ?? "").trim();
  const currency = String(formData.get("currency") ?? "USD").trim() === "ARS" ? "ARS" : "USD";
  const blueRate = Number(formData.get("blue_rate"));
  const amount = Number(formData.get("amount"));
  const holder = String(formData.get("holder") ?? "").trim() || null;
  const senaUsd = Number(formData.get("sena_usd"));
  const senaHolder = String(formData.get("sena_holder") ?? "").trim() || null;
  if (!reservationId) return { ok: false, error: "Falta la reserva" };
  if (!paidOn) return { ok: false, error: "Falta la fecha de pago" };
  if (currency === "ARS" && (!Number.isFinite(blueRate) || blueRate <= 0))
    return { ok: false, error: "Falta el valor del dólar blue" };
  const hasSena = Number.isFinite(senaUsd) && senaUsd > 0;
  const hasResto = Number.isFinite(amount) && amount > 0;
  if (!hasSena && !hasResto) return { ok: false, error: "Falta el monto" };

  const res = await writeAction(async (db) => {
    const [r] = await db<{
      guest_name: string | null; cabin: string | null; checkin: string;
      deposit_ars: string | null; deposit_currency: string | null; deposit_account: string | null;
    }[]>`
      SELECT guest_name, cabin, to_char(checkin,'YYYY-MM-DD') AS checkin,
             deposit_ars, deposit_currency, deposit_account
      FROM reservations WHERE id = ${reservationId}`;
    if (!r) throw new Error("Reserva no encontrada");
    await db.begin(async (tx) => {
      if (hasSena) {
        const senaArs = r.deposit_currency === "ARS" && r.deposit_ars ? Number(r.deposit_ars) : null;
        const method = senaMethod(r.deposit_account);
        await tx`
          INSERT INTO transactions
            (kind, date, description, amount_usd, amount_ars, blue_rate, currency,
             holder, notes, cabin, payment_method_raw, payment_method,
             reservation_id, source_sheet, part)
          VALUES ('ingreso', ${r.checkin}, ${r.guest_name}, ${senaUsd}, ${senaArs},
                  ${senaArs ? senaArs / senaUsd : null}, 'USD', ${senaHolder},
                  ${"Seña"}, ${r.cabin}, ${method}, ${method},
                  ${reservationId}, 'app', 'sena')`;
      }
      if (hasResto) {
        const amountUsd = currency === "ARS" ? amount / blueRate : amount;
        const amountArs = currency === "ARS" ? amount : null;
        await tx`
          INSERT INTO transactions
            (kind, date, description, amount_usd, amount_ars, blue_rate, currency,
             holder, notes, cabin, payment_method_raw, payment_method,
             reservation_id, source_sheet, part, paid_on)
          VALUES ('ingreso', ${r.checkin}, ${r.guest_name}, ${amountUsd}, ${amountArs},
                  ${currency === "ARS" ? blueRate : null}, ${currency}, ${holder},
                  ${notes || null}, ${r.cabin},
                  ${paymentMethod || null}, ${paymentMethod || null},
                  ${reservationId}, 'app', ${hasSena ? "resto" : null}, ${paidOn})`;
      }
      await tx`UPDATE reservations SET collected = 1 WHERE id = ${reservationId}`;
      await tx`INSERT INTO res_cobradas (reservation_id) VALUES (${reservationId})
               ON CONFLICT DO NOTHING`;
    });
  });
  if (!res.ok) return res;
  revalidate();
  revalidatePath("/alquileres");
  return { ok: true };
}

/** "Está bien": acepta la diferencia entre lo cobrado y el total de la reserva
 *  (descuento acordado, redondeo del blue…). Con 0/vacío vuelve a avisar. */
export async function setDiferenciaReserva(
  reservationId: string,
  discountUsd: number | null,
): Promise<ActionResult> {
  if (!reservationId) return { ok: false, error: "Falta la reserva" };
  const res = await writeAction(
    (db) => db`UPDATE reservations SET discount_usd = ${discountUsd || null}
               WHERE id = ${reservationId}`,
  );
  if (!res.ok) return res;
  revalidate();
  revalidatePath("/alquileres");
  return { ok: true };
}

/** Vincular una reserva con un ingreso ya cargado (evita duplicar el cobro). */
export async function vincularCobro(
  reservationId: string,
  txId: string,
): Promise<ActionResult> {
  const res = await writeAction((db) =>
    db.begin(async (tx) => {
      const [t] = await tx<{ source_sheet: string; source_row: number | null }[]>`
        UPDATE transactions SET reservation_id = ${reservationId}
        WHERE id = ${txId} RETURNING source_sheet, source_row`;
      if (!t) throw new Error("Ingreso no encontrado");
      // los ingresos de la planilla se recargan en cada push: persistir el vínculo
      if (t.source_sheet !== "app" && t.source_row !== null) {
        await tx`
          INSERT INTO tx_links (reservation_id, source_sheet, source_row)
          VALUES (${reservationId}, ${t.source_sheet}, ${t.source_row})
          ON CONFLICT (source_sheet, source_row)
          DO UPDATE SET reservation_id = EXCLUDED.reservation_id`;
      }
      await tx`UPDATE reservations SET collected = 1 WHERE id = ${reservationId}`;
      await tx`INSERT INTO res_cobradas (reservation_id) VALUES (${reservationId})
               ON CONFLICT DO NOTHING`;
    }),
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

/** Marcar cobrada sin crear ingreso (cuando ya estaba cargado de otra forma). */
export async function marcarCobrada(reservationId: string): Promise<ActionResult> {
  const res = await writeAction((db) =>
    db.begin(async (tx) => {
      await tx`UPDATE reservations SET collected = 1 WHERE id = ${reservationId}`;
      await tx`INSERT INTO res_cobradas (reservation_id) VALUES (${reservationId})
               ON CONFLICT DO NOTHING`;
    }),
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

/** Marcar una reserva como invitación: nunca se cobra, sale de pendientes. */
export async function marcarInvitada(reservationId: string): Promise<ActionResult> {
  const res = await writeAction(
    (db) => db`INSERT INTO res_invitaciones (reservation_id) VALUES (${reservationId})
               ON CONFLICT DO NOTHING`,
  );
  if (!res.ok) return res;
  revalidatePath("/alquileres");
  revalidate();
  return { ok: true };
}

/** "A quién" de una entrega. Mica se guarda como NULL (igual que las históricas). */
function parseToHolder(formData: FormData): string | null {
  const v = String(formData.get("to_holder") ?? "").trim();
  return v && v !== "Mica" ? v : null;
}

/** Parsea moneda + monto de una entrega. En pesos usa amount_ars (+ blue
 *  opcional para el USD-equiv); en USD usa amount_usd. */
function parseEntregaAmounts(formData: FormData):
  | { ok: true; currency: string; amountUsd: number | null; amountArs: number | null }
  | { ok: false; error: string } {
  const currency = String(formData.get("currency") ?? "USD").trim() === "ARS" ? "ARS" : "USD";
  if (currency === "ARS") {
    const amountArs = Number(formData.get("amount_ars"));
    if (!Number.isFinite(amountArs) || amountArs <= 0)
      return { ok: false, error: "Monto inválido" };
    const blue = Number(formData.get("blue_rate"));
    const amountUsd = Number.isFinite(blue) && blue > 0 ? amountArs / blue : null;
    return { ok: true, currency, amountUsd, amountArs };
  }
  const amountUsd = Number(formData.get("amount_usd"));
  if (!Number.isFinite(amountUsd) || amountUsd <= 0)
    return { ok: false, error: "Monto inválido" };
  return { ok: true, currency, amountUsd, amountArs: null };
}

/** Registrar que un holder entregó plata a otro (baja su contador y, si quien
 *  recibe no es Mica, sube el de quien recibe; casi siempre termina en Carlos). Puede ir atada a un
 *  cobro puntual (transaction_id) o ser una entrega suelta. Moneda USD o pesos. */
export async function addEntrega(formData: FormData): Promise<ActionResult> {
  const date = String(formData.get("date") ?? "");
  const holder = String(formData.get("holder") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const transactionId = String(formData.get("transaction_id") ?? "").trim();
  const toHolder = parseToHolder(formData);

  if (!date) return { ok: false, error: "Falta la fecha" };
  if (!holder) return { ok: false, error: "Falta quién entrega" };
  if (holder === (toHolder ?? "Mica")) return { ok: false, error: "Entrega y recibe la misma persona" };
  const m = parseEntregaAmounts(formData);
  if (!m.ok) return m;

  const res = await writeAction(
    (db) => db`
      INSERT INTO entregas (date, holder, to_holder, amount_usd, amount_ars, currency,
                            transaction_id, notes)
      VALUES (${date}, ${holder}, ${toHolder}, ${m.amountUsd}, ${m.amountArs}, ${m.currency},
              ${transactionId || null}, ${notes || null})`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

/** Editar una entrega ya registrada (desde el popup del "+"). */
export async function updateEntrega(formData: FormData): Promise<ActionResult> {
  const id = String(formData.get("id") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  const holder = String(formData.get("holder") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const toHolder = parseToHolder(formData);
  if (!id) return { ok: false, error: "Falta el id" };
  if (!date) return { ok: false, error: "Falta la fecha" };
  if (!holder) return { ok: false, error: "Falta quién entrega" };
  if (holder === (toHolder ?? "Mica")) return { ok: false, error: "Entrega y recibe la misma persona" };
  const m = parseEntregaAmounts(formData);
  if (!m.ok) return m;

  const res = await writeAction(
    (db) => db`
      UPDATE entregas
      SET date = ${date}, holder = ${holder}, to_holder = ${toHolder}, amount_usd = ${m.amountUsd},
          amount_ars = ${m.amountArs}, currency = ${m.currency}, notes = ${notes || null}
      WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

/** Deshacer una entrega (soft-delete; nunca se borra la fila). Reversible. */
export async function cancelEntrega(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE entregas SET cancelled_at = now() WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}

/** Restaurar una entrega previamente deshecha. */
export async function restoreEntrega(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE entregas SET cancelled_at = NULL WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidate();
  return { ok: true };
}
