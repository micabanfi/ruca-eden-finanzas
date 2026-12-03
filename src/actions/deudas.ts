"use server";

import { revalidatePath } from "next/cache";
import { writeAction } from "@/lib/db";
import type { ActionResult } from "@/actions/transactions";

/** Registrar que se le devolvió plata a Mica o a Carlos (baja lo que se le debe). */
export async function addPagoDeuda(formData: FormData): Promise<ActionResult> {
  const persona = String(formData.get("persona") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  const usd = Number(formData.get("amount_usd"));
  const notes = String(formData.get("notes") ?? "").trim();
  if (persona !== "Mica" && persona !== "Carlos") return { ok: false, error: "Elegí a quién" };
  if (!date) return { ok: false, error: "Falta la fecha" };
  if (!Number.isFinite(usd) || usd <= 0) return { ok: false, error: "Monto inválido" };
  const res = await writeAction(
    (db) => db`
      INSERT INTO deudas (persona, kind, date, amount_usd, notes)
      VALUES (${persona}, 'pago', ${date}, ${usd}, ${notes || null})`,
  );
  if (!res.ok) return res;
  revalidatePath("/dashboard");
  return { ok: true };
}

/** Deshacer un pago registrado (soft-delete, reversible desde la base). */
export async function cancelPagoDeuda(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE deudas SET cancelled_at = now() WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidatePath("/dashboard");
  return { ok: true };
}
