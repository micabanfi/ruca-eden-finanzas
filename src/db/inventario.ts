import { sql } from "@/lib/db";
import type { ChecklistRow, InvItem } from "@/lib/inventario";

export async function getInventoryItems(): Promise<InvItem[]> {
  const rows = await sql<(Omit<InvItem, "photo_ids" | "archived_photo_ids"> & {
    photo_ids: string | null;
    archived_photo_ids: string | null;
  })[]>`
    SELECT i.id, i.category, i.name, i.model, i.cabin, i.room,
           i.width_cm, i.length_cm, i.height_cm, i.quantity, i.link, i.notes,
           i.status, i.needs_review,
           to_char(i.archived_at, 'YYYY-MM-DD') AS archived_at,
           (SELECT string_agg(p.id::text, ',' ORDER BY p.id)
              FROM inventory_photos p
             WHERE p.item_id = i.id AND p.archived_at IS NULL) AS photo_ids,
           (SELECT string_agg(p.id::text, ',' ORDER BY p.id)
              FROM inventory_photos p
             WHERE p.item_id = i.id AND p.archived_at IS NOT NULL) AS archived_photo_ids
    FROM inventory_items i
    ORDER BY i.category, i.cabin NULLS FIRST, i.room NULLS FIRST, i.name, i.id`;
  const ids = (v: string | null) => (v ? v.split(",") : []);
  return rows.map((r) => ({
    ...r,
    photo_ids: ids(r.photo_ids),
    archived_photo_ids: ids(r.archived_photo_ids),
  }));
}

export async function getChecklist(): Promise<ChecklistRow[]> {
  const [items, cells] = await Promise.all([
    sql<Omit<ChecklistRow, "cells">[]>`
      SELECT id, section, name, kind, to_char(archived_at, 'YYYY-MM-DD') AS archived_at
      FROM inventory_checklist_items
      ORDER BY sort, id`,
    sql<{ item_id: string; cabin: string; present: boolean; qty: number | null }[]>`
      SELECT item_id, cabin, present, qty FROM inventory_checklist`,
  ]);
  const byItem = new Map<string, ChecklistRow["cells"]>();
  for (const c of cells) {
    const m = byItem.get(c.item_id) ?? {};
    m[c.cabin] = { present: c.present, qty: c.qty };
    byItem.set(c.item_id, m);
  }
  return items.map((i) => ({ ...i, cells: byItem.get(i.id) ?? {} }));
}
