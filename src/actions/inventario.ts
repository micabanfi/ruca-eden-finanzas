"use server";

import { revalidatePath } from "next/cache";
import { writeAction } from "@/lib/db";
import type { ActionResult } from "@/actions/transactions";
import { INV_CABINS, INV_STATUSES } from "@/lib/inventario";

const PATH = "/inventario";
const MAX_PHOTO_BYTES = 3 * 1024 * 1024; // el navegador ya la achica a ~1600px

function txt(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? "").trim();
  return v || null;
}

function num(fd: FormData, k: string): number | null | "bad" {
  const raw = String(fd.get(k) ?? "").trim().replace(",", ".");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : "bad";
}

// ── Ítems (alta / edición / archivar / restaurar) ───────────────────────────

export async function saveInventoryItem(formData: FormData): Promise<ActionResult> {
  const id = txt(formData, "id");
  const category = txt(formData, "category");
  const name = txt(formData, "name");
  const cabin = txt(formData, "cabin");
  const status = txt(formData, "status") ?? "en uso";
  if (!category) return { ok: false, error: "Elegí una categoría" };
  if (!name) return { ok: false, error: "Poné qué es" };
  if (cabin && !(INV_CABINS as readonly string[]).includes(cabin))
    return { ok: false, error: "Cabaña inválida" };
  if (!(INV_STATUSES as readonly string[]).includes(status))
    return { ok: false, error: "Estado inválido" };

  const width_cm = num(formData, "width_cm");
  const length_cm = num(formData, "length_cm");
  const height_cm = num(formData, "height_cm");
  const quantity = num(formData, "quantity");
  if ([width_cm, length_cm, height_cm, quantity].includes("bad"))
    return { ok: false, error: "Las medidas y la cantidad tienen que ser números" };
  if (quantity !== null && !Number.isInteger(quantity))
    return { ok: false, error: "La cantidad tiene que ser un número entero" };

  const link = txt(formData, "link");
  if (link && !/^https?:\/\//i.test(link))
    return { ok: false, error: "El link tiene que empezar con http:// o https://" };

  const row = {
    category,
    name,
    model: txt(formData, "model"),
    cabin,
    room: txt(formData, "room"),
    width_cm,
    length_cm,
    height_cm,
    quantity,
    link,
    notes: txt(formData, "notes"),
    status,
    needs_review: formData.get("needs_review") === "on",
  };

  const res = await writeAction((db) =>
    id
      ? db`UPDATE inventory_items SET ${db(row)}, updated_at = now() WHERE id = ${id}`
      : db`INSERT INTO inventory_items ${db(row)}`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

export async function archiveInventoryItem(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE inventory_items SET archived_at = now() WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

export async function restoreInventoryItem(id: string): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction(
    (db) => db`UPDATE inventory_items SET archived_at = NULL WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

// ── Fotos ────────────────────────────────────────────────────────────────────

export async function addInventoryPhoto(formData: FormData): Promise<ActionResult> {
  const itemId = txt(formData, "item_id");
  const file = formData.get("file");
  if (!itemId) return { ok: false, error: "Falta el ítem" };
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Falta la foto" };
  if (!/^image\/(jpeg|png|webp)$/.test(file.type))
    return { ok: false, error: "La foto tiene que ser JPG, PNG o WebP" };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, error: "La foto es muy pesada (máx 3 MB)" };

  const data = Buffer.from(await file.arrayBuffer());
  const res = await writeAction(
    (db) => db`INSERT INTO inventory_photos (item_id, mime, data)
               VALUES (${itemId}, ${file.type}, ${data})`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

export async function setInventoryPhotoArchived(
  id: string,
  archived: boolean,
): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction((db) =>
    archived
      ? db`UPDATE inventory_photos SET archived_at = now() WHERE id = ${id}`
      : db`UPDATE inventory_photos SET archived_at = NULL WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

// ── Checklist "qué hay en cada cabaña" ───────────────────────────────────────

export async function setChecklistCell(
  itemId: string,
  cabin: string,
  present: boolean,
  qty: number | null,
): Promise<ActionResult> {
  if (!itemId) return { ok: false, error: "Falta el objeto" };
  if (!(INV_CABINS as readonly string[]).includes(cabin))
    return { ok: false, error: "Cabaña inválida" };
  if (qty !== null && (!Number.isInteger(qty) || qty < 0))
    return { ok: false, error: "Cantidad inválida" };
  const res = await writeAction(
    (db) => db`
      INSERT INTO inventory_checklist (item_id, cabin, present, qty)
      VALUES (${itemId}, ${cabin}, ${present}, ${qty})
      ON CONFLICT (item_id, cabin)
      DO UPDATE SET present = EXCLUDED.present, qty = EXCLUDED.qty, updated_at = now()`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

export async function addChecklistItem(formData: FormData): Promise<ActionResult> {
  const section = txt(formData, "section");
  const name = txt(formData, "name");
  const kind = txt(formData, "kind") === "count" ? "count" : "check";
  if (!section) return { ok: false, error: "Poné la sección (ej. Cocina)" };
  if (!name) return { ok: false, error: "Poné el objeto" };
  const res = await writeAction(
    (db) => db`
      INSERT INTO inventory_checklist_items (section, name, kind, sort)
      VALUES (${section}, ${name}, ${kind},
              (SELECT COALESCE(max(sort), 0) + 1 FROM inventory_checklist_items))`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}

export async function setChecklistItemArchived(
  id: string,
  archived: boolean,
): Promise<ActionResult> {
  if (!id) return { ok: false, error: "Falta el id" };
  const res = await writeAction((db) =>
    archived
      ? db`UPDATE inventory_checklist_items SET archived_at = now() WHERE id = ${id}`
      : db`UPDATE inventory_checklist_items SET archived_at = NULL WHERE id = ${id}`,
  );
  if (!res.ok) return res;
  revalidatePath(PATH);
  return { ok: true };
}
