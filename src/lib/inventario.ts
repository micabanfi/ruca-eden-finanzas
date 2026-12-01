// Tipos y listas del Inventario. Módulo puro: se importa desde cliente y servidor.

// Ruca y Ruca Chico son la misma casa → en el inventario van juntas como "Ruca".
export const INV_CABINS = ["Alerce", "Coihue", "Maiten", "Ruca", "Ruqui"] as const;

export const INV_CATEGORIES = [
  "Camas",
  "Sillones",
  "Ventanas",
  "Ropa blanca",
  "Vajilla",
  "Electro",
  "Wifi",
  "Iluminación",
  "Grifería",
  "Exterior",
  "Aromas",
  "Limpieza",
  "Otros",
];

export const INV_STATUSES = ["en uso", "reemplazado"] as const;

export interface InvItem {
  id: string;
  category: string;
  name: string;
  model: string | null;
  cabin: string | null; // NULL = todas
  room: string | null;
  width_cm: string | null; // numeric → string (postgres.js)
  length_cm: string | null;
  height_cm: string | null;
  quantity: number | null;
  link: string | null;
  notes: string | null;
  status: "en uso" | "reemplazado";
  needs_review: boolean;
  archived_at: string | null;
  photo_ids: string[];
  archived_photo_ids: string[];
}

export interface ChecklistRow {
  id: string;
  section: string;
  name: string;
  kind: "check" | "count";
  archived_at: string | null;
  cells: Record<string, { present: boolean; qty: number | null }>;
}

/** "90 ancho × 190 largo × 20 alto" (solo las medidas cargadas). */
export function fmtMedidas(i: Pick<InvItem, "width_cm" | "length_cm" | "height_cm">): string {
  const n = (v: string | null) => (v == null ? null : String(Number(v)));
  const parts = [
    n(i.width_cm) && `${n(i.width_cm)} ancho`,
    n(i.length_cm) && `${n(i.length_cm)} largo`,
    n(i.height_cm) && `${n(i.height_cm)} alto`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" × ")} cm` : "";
}
