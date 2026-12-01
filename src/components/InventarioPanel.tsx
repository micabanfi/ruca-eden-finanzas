"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import {
  addChecklistItem,
  addInventoryPhoto,
  archiveInventoryItem,
  restoreInventoryItem,
  saveInventoryItem,
  setChecklistCell,
  setChecklistItemArchived,
  setInventoryPhotoArchived,
} from "@/actions/inventario";
import {
  INV_CABINS,
  INV_CATEGORIES,
  INV_STATUSES,
  fmtMedidas,
  type ChecklistRow,
  type InvItem,
} from "@/lib/inventario";

const th =
  "border-b border-neutral-300 bg-neutral-100 px-2 py-1 text-left text-xs font-semibold whitespace-nowrap";
const td = "border-b border-neutral-100 px-2 py-1 align-top";
const input = "rounded border border-neutral-300 px-2 py-1 text-sm";
const btn =
  "rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs hover:bg-neutral-100 disabled:opacity-50";
const DASH = <span className="text-neutral-300">—</span>;

const photoUrl = (id: string) => `/inventario/foto/${id}`;

type View = "equipamiento" | "checklist";

export default function InventarioPanel({
  items,
  checklist,
}: {
  items: InvItem[];
  checklist: ChecklistRow[];
}) {
  const [view, setView] = useState<View>("equipamiento");
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(
          [
            ["equipamiento", "Equipamiento y marcas"],
            ["checklist", "Qué hay en cada cabaña"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`rounded-full px-3 py-1 text-sm ${
              view === v
                ? "bg-green-800 text-white"
                : "border border-neutral-300 text-neutral-700 hover:bg-neutral-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {view === "equipamiento" ? (
        <Equipamiento items={items} />
      ) : (
        <Checklist rows={checklist} />
      )}
    </div>
  );
}

// ── Equipamiento y marcas ────────────────────────────────────────────────────

function catOrder(c: string) {
  const i = INV_CATEGORIES.indexOf(c);
  return i === -1 ? INV_CATEGORIES.length : i;
}

function Equipamiento({ items }: { items: InvItem[] }) {
  const [cabin, setCabin] = useState("");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [showReplaced, setShowReplaced] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // id o "new"
  const [lightbox, setLightbox] = useState<string | null>(null);

  const active = items.filter((i) => !i.archived_at);
  const archived = items.filter((i) => i.archived_at);
  const archivedPhotos = items.flatMap((i) =>
    i.archived_photo_ids.map((pid) => ({ pid, item: i })),
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return active.filter((i) => {
      // "todas" (cabin NULL) aparece en cualquier cabaña
      if (cabin && i.cabin && i.cabin !== cabin) return false;
      if (category && i.category !== category) return false;
      if (!showReplaced && i.status === "reemplazado") return false;
      if (needle) {
        const hay = [i.name, i.model, i.room, i.notes, i.category, i.cabin]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [active, cabin, category, q, showReplaced]);

  const groups = useMemo(() => {
    const m = new Map<string, InvItem[]>();
    for (const i of filtered)
      m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m.entries()].sort((a, b) => catOrder(a[0]) - catOrder(b[0]));
  }, [filtered]);

  const replacedCount = active.filter((i) => i.status === "reemplazado").length;
  const categories = [
    ...new Set([...INV_CATEGORIES, ...items.map((i) => i.category)]),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={input}
          value={cabin}
          onChange={(e) => setCabin(e.target.value)}
        >
          <option value="">Todas las cabañas</option>
          {INV_CABINS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select
          className={input}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input
          className={`${input} w-56`}
          placeholder="Buscar (toalla, Nadir, 160…)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {replacedCount > 0 && (
          <label className="flex items-center gap-1 text-xs text-neutral-600">
            <input
              type="checkbox"
              checked={showReplaced}
              onChange={(e) => setShowReplaced(e.target.checked)}
            />
            Mostrar reemplazados ({replacedCount})
          </label>
        )}
        <button
          className="ml-auto rounded bg-green-800 px-3 py-1 text-sm text-white hover:bg-green-900"
          onClick={() => setEditing("new")}
        >
          + Agregar ítem
        </button>
      </div>

      {editing === "new" && (
        <div className="rounded border border-green-700 bg-green-50 p-3">
          <ItemForm
            item={null}
            defaults={{ cabin, category }}
            categories={categories}
            onDone={() => setEditing(null)}
          />
        </div>
      )}

      {groups.length === 0 && (
        <p className="py-8 text-center text-sm text-neutral-500">
          Nada con esos filtros.
        </p>
      )}

      {groups.map(([cat, rows]) => (
        <section
          key={cat}
          className="rounded border border-neutral-300 bg-white"
        >
          <h3 className="border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm font-semibold text-green-800">
            {cat}{" "}
            <span className="font-normal text-neutral-400">
              ({rows.length})
            </span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Fotos</th>
                  <th className={th}>Qué</th>
                  <th className={th}>Marca / modelo</th>
                  <th className={th}>Cabaña</th>
                  <th className={th}>Ambiente</th>
                  <th className={th}>Medidas</th>
                  <th className={th}>Cant.</th>
                  <th className={th}>Notas</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) =>
                  editing === i.id ? (
                    <tr key={i.id}>
                      <td
                        colSpan={9}
                        className="border-b border-green-700 bg-green-50 p-3"
                      >
                        <ItemForm
                          item={i}
                          categories={categories}
                          onDone={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <ItemRow
                      key={i.id}
                      item={i}
                      onEdit={() => setEditing(i.id)}
                      onOpenPhoto={setLightbox}
                    />
                  ),
                )}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {(archived.length > 0 || archivedPhotos.length > 0) && (
        <details className="rounded border border-neutral-200 bg-neutral-50 p-3 text-sm">
          <summary className="cursor-pointer text-neutral-600">
            Archivados ({archived.length} ítems, {archivedPhotos.length} fotos)
          </summary>
          <ul className="mt-2 space-y-1">
            {archived.map((i) => (
              <li key={i.id} className="flex items-center gap-2">
                <span className="text-neutral-500">
                  {i.category} · {i.name}
                  {i.model ? ` · ${i.model}` : ""} · {i.cabin ?? "Todas"}{" "}
                  (archivado {i.archived_at})
                </span>
                <ActionBtn
                  label="Restaurar"
                  run={() => restoreInventoryItem(i.id)}
                />
              </li>
            ))}
            {archivedPhotos.map(({ pid, item }) => (
              <li key={pid} className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoUrl(pid)}
                  alt=""
                  className="h-10 w-10 rounded object-cover"
                />
                <span className="text-neutral-500">
                  Foto de {item.name} ({item.cabin ?? "Todas"})
                </span>
                <ActionBtn
                  label="Restaurar foto"
                  run={() => setInventoryPhotoArchived(pid, false)}
                />
              </li>
            ))}
          </ul>
        </details>
      )}

      {lightbox && (
        <Lightbox photoId={lightbox} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}

function ItemRow({
  item: i,
  onEdit,
  onOpenPhoto,
}: {
  item: InvItem;
  onEdit: () => void;
  onOpenPhoto: (id: string) => void;
}) {
  const replaced = i.status === "reemplazado";
  const medidas = fmtMedidas(i);
  return (
    <tr className={replaced ? "text-neutral-400" : ""}>
      <td className={td}>
        <div className="flex items-center gap-1">
          {i.photo_ids.map((pid) => (
            <button
              key={pid}
              onClick={() => onOpenPhoto(pid)}
              title="Ver foto"
              className="shrink-0"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl(pid)}
                alt={i.name}
                loading="lazy"
                className="h-12 w-12 max-w-none rounded border border-neutral-200 object-cover"
              />
            </button>
          ))}
          <PhotoUpload itemId={i.id} />
        </div>
      </td>
      <td className={td}>
        <span className={replaced ? "line-through" : "font-medium"}>
          {i.name}
        </span>
        {replaced && (
          <span className="ml-1 rounded bg-neutral-200 px-1.5 py-0.5 text-xs text-neutral-600">
            reemplazado
          </span>
        )}
        {i.needs_review && (
          <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
            revisar
          </span>
        )}
      </td>
      <td className={td}>
        {i.model ?? DASH}
        {i.link && (
          <a
            href={i.link}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-1 text-xs text-green-700 underline hover:text-green-900"
          >
            link ↗
          </a>
        )}
      </td>
      <td className={`${td} whitespace-nowrap`}>
        {i.cabin ?? <span className="text-neutral-500">Todas</span>}
      </td>
      <td className={td}>{i.room ?? DASH}</td>
      <td className={`${td} whitespace-nowrap`}>{medidas || DASH}</td>
      <td className={td}>{i.quantity ?? DASH}</td>
      <td className={`${td} max-w-xs text-xs text-neutral-600`}>
        {i.notes ?? ""}
      </td>
      <td className={`${td} whitespace-nowrap`}>
        <button className={btn} onClick={onEdit} title="Editar">
          ✏️
        </button>{" "}
        <ActionBtn
          label="🗄"
          title="Archivar (se puede restaurar)"
          confirmMsg={`¿Archivar "${i.name}"${i.cabin ? ` de ${i.cabin}` : ""}? Se puede restaurar.`}
          run={() => archiveInventoryItem(i.id)}
        />
      </td>
    </tr>
  );
}

function ItemForm({
  item,
  defaults,
  categories,
  onDone,
}: {
  item: InvItem | null;
  defaults?: { cabin: string; category: string };
  categories: string[];
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = (v: string | null) => (v == null ? "" : String(Number(v)));

  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await saveInventoryItem(fd);
      if (!res.ok) setError(res.error ?? "No se pudo guardar");
      else onDone();
    });
  }

  const label = "flex flex-col gap-0.5 text-xs text-neutral-600";
  return (
    <form action={submit} className="space-y-2">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <label className={label}>
          Categoría *
          <input
            name="category"
            list="inv-categories"
            required
            className={input}
            defaultValue={item?.category ?? defaults?.category ?? ""}
          />
        </label>
        <label className={label}>
          Qué es *
          <input
            name="name"
            required
            className={input}
            defaultValue={item?.name ?? ""}
          />
        </label>
        <label className={`${label} col-span-2`}>
          Marca / modelo
          <input
            name="model"
            className={input}
            defaultValue={item?.model ?? ""}
          />
        </label>
        <label className={label}>
          Cabaña
          <select
            name="cabin"
            className={input}
            defaultValue={item ? (item.cabin ?? "") : (defaults?.cabin ?? "")}
          >
            <option value="">Todas</option>
            {INV_CABINS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Ambiente
          <input
            name="room"
            className={input}
            placeholder="cuarto principal, afuera…"
            defaultValue={item?.room ?? ""}
          />
        </label>
        <label className={label}>
          Cantidad
          <input
            name="quantity"
            inputMode="numeric"
            className={input}
            defaultValue={item?.quantity ?? ""}
          />
        </label>
        <label className={label}>
          Estado
          <select
            name="status"
            className={input}
            defaultValue={item?.status ?? "en uso"}
          >
            {INV_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Ancho (cm)
          <input
            name="width_cm"
            inputMode="decimal"
            className={input}
            defaultValue={n(item?.width_cm ?? null)}
          />
        </label>
        <label className={label}>
          Largo (cm)
          <input
            name="length_cm"
            inputMode="decimal"
            className={input}
            defaultValue={n(item?.length_cm ?? null)}
          />
        </label>
        <label className={label}>
          Alto (cm)
          <input
            name="height_cm"
            inputMode="decimal"
            className={input}
            defaultValue={n(item?.height_cm ?? null)}
          />
        </label>
        <label className={label}>
          Link de compra
          <input
            name="link"
            type="url"
            className={input}
            placeholder="https://…"
            defaultValue={item?.link ?? ""}
          />
        </label>
        <label className={`${label} col-span-2 md:col-span-3`}>
          Notas
          <input
            name="notes"
            className={input}
            defaultValue={item?.notes ?? ""}
          />
        </label>
        <label className="flex items-center gap-1 self-end text-xs text-neutral-600">
          <input
            type="checkbox"
            name="needs_review"
            defaultChecked={item?.needs_review ?? false}
          />
          A revisar
        </label>
      </div>
      <datalist id="inv-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-green-800 px-3 py-1 text-sm text-white hover:bg-green-900 disabled:opacity-50"
        >
          {pending ? "Guardando…" : "Guardar"}
        </button>
        <button
          type="button"
          className={btn}
          onClick={onDone}
          disabled={pending}
        >
          Cancelar
        </button>
        {error && <span className="text-sm text-red-700">{error}</span>}
      </div>
    </form>
  );
}

/** Achica la foto en el navegador (máx 1600px, JPEG) antes de subirla. */
async function resizeImage(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) =>
        b ? resolve(b) : reject(new Error("No se pudo procesar la foto")),
      "image/jpeg",
      0.82,
    ),
  );
}

function PhotoUpload({ itemId }: { itemId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    start(async () => {
      try {
        const blob = await resizeImage(file);
        const fd = new FormData();
        fd.set("item_id", itemId);
        fd.set("file", new File([blob], "foto.jpg", { type: "image/jpeg" }));
        const res = await addInventoryPhoto(fd);
        if (!res.ok) setError(res.error ?? "No se pudo subir");
      } catch {
        setError("No se pudo leer la foto");
      }
    });
  }

  return (
    <>
      <button
        className={`${btn} h-12 w-10 shrink-0`}
        onClick={() => ref.current?.click()}
        disabled={pending}
        title={error ?? "Subir foto"}
      >
        {pending ? "…" : error ? "⚠️" : "+📷"}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onPick}
      />
    </>
  );
}

function Lightbox({
  photoId,
  onClose,
}: {
  photoId: string;
  onClose: () => void;
}) {
  const [pending, start] = useTransition();
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-4"
      onClick={onClose}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photoUrl(photoId)}
        alt=""
        className="max-h-[85vh] max-w-full rounded"
        onClick={(e) => e.stopPropagation()}
      />
      <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
        <a
          href={photoUrl(photoId)}
          target="_blank"
          rel="noopener noreferrer"
          className={btn}
        >
          Abrir original ↗
        </a>
        <button
          className={btn}
          disabled={pending}
          onClick={() => {
            if (
              !confirm(
                "¿Archivar esta foto? Se puede restaurar desde Archivados.",
              )
            )
              return;
            start(async () => {
              const res = await setInventoryPhotoArchived(photoId, true);
              if (res.ok) onClose();
              else alert(res.error);
            });
          }}
        >
          🗄 Archivar foto
        </button>
        <button className={btn} onClick={onClose}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

function ActionBtn({
  label,
  title,
  confirmMsg,
  run,
}: {
  label: string;
  title?: string;
  confirmMsg?: string;
  run: () => Promise<{ ok: boolean; error?: string }>;
}) {
  const [pending, start] = useTransition();
  return (
    <button
      className={btn}
      title={title}
      disabled={pending}
      onClick={() => {
        if (confirmMsg && !confirm(confirmMsg)) return;
        start(async () => {
          const res = await run();
          if (!res.ok) alert(res.error);
        });
      }}
    >
      {pending ? "…" : label}
    </button>
  );
}

// ── Checklist: qué hay en cada cabaña ────────────────────────────────────────

function Checklist({ rows }: { rows: ChecklistRow[] }) {
  const active = rows.filter((r) => !r.archived_at);
  const archived = rows.filter((r) => r.archived_at);
  const sections = useMemo(() => {
    const m = new Map<string, ChecklistRow[]>();
    for (const r of active) m.set(r.section, [...(m.get(r.section) ?? []), r]);
    return [...m.entries()];
  }, [active]);

  return (
    <div className="space-y-4">
      <p className="text-xs text-neutral-500">
        Click en una celda para cambiar ✓/✗. En las filas con cantidad, escribí
        el número.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {sections.map(([section, items]) => (
          <section
            key={section}
            className="rounded border border-neutral-300 bg-white"
          >
            <h3 className="border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm font-semibold text-green-800">
              {section}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Objeto</th>
                    {INV_CABINS.map((c) => (
                      <th key={c} className={`${th} text-center`}>
                        {c}
                      </th>
                    ))}
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id}>
                      <td className={td}>{r.name}</td>
                      {INV_CABINS.map((c) => (
                        <td key={c} className={`${td} text-center`}>
                          <Cell row={r} cabin={c} />
                        </td>
                      ))}
                      <td className={td}>
                        <ActionBtn
                          label="🗄"
                          title="Archivar fila"
                          confirmMsg={`¿Archivar "${r.name}" del checklist? Se puede restaurar.`}
                          run={() => setChecklistItemArchived(r.id, true)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>

      <NewChecklistItem sections={sections.map(([s]) => s)} />

      {archived.length > 0 && (
        <details className="rounded border border-neutral-200 bg-neutral-50 p-3 text-sm">
          <summary className="cursor-pointer text-neutral-600">
            Filas archivadas ({archived.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {archived.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-2 text-neutral-500"
              >
                {r.section} · {r.name}
                <ActionBtn
                  label="Restaurar"
                  run={() => setChecklistItemArchived(r.id, false)}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Cell({ row, cabin }: { row: ChecklistRow; cabin: string }) {
  const cell = row.cells[cabin];
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);

  const save = (present: boolean, qty: number | null) =>
    start(async () => {
      const res = await setChecklistCell(row.id, cabin, present, qty);
      setError(!res.ok);
    });

  if (row.kind === "count") {
    return (
      <input
        key={cell?.qty ?? "none"}
        inputMode="numeric"
        className={`w-12 rounded border px-1 py-0.5 text-center text-sm ${
          error ? "border-red-500" : "border-neutral-300"
        } ${pending ? "opacity-50" : ""}`}
        defaultValue={cell?.qty ?? ""}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          const qty = raw === "" ? null : Number(raw);
          if (qty !== null && (!Number.isInteger(qty) || qty < 0))
            return setError(true);
          if (qty === (cell?.qty ?? null)) return;
          save(qty !== null && qty > 0, qty);
        }}
      />
    );
  }

  const present = cell?.present ?? false;
  return (
    <button
      disabled={pending}
      onClick={() => save(!present, null)}
      title={error ? "No se pudo guardar" : "Click para cambiar"}
      className={`h-7 w-9 rounded text-sm ${
        error
          ? "bg-red-200"
          : !cell
            ? "bg-neutral-100 text-neutral-400"
            : present
              ? "bg-green-100 text-green-800"
              : "bg-red-50 text-red-400"
      } ${pending ? "opacity-50" : ""}`}
    >
      {!cell ? "?" : present ? "✓" : "✗"}
    </button>
  );
}

function NewChecklistItem({ sections }: { sections: string[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={formRef}
      action={(fd) =>
        start(async () => {
          setError(null);
          const res = await addChecklistItem(fd);
          if (!res.ok) setError(res.error ?? "No se pudo agregar");
          else formRef.current?.reset();
        })
      }
      className="flex flex-wrap items-center gap-2 rounded border border-dashed border-neutral-300 p-3"
    >
      <span className="text-sm font-medium text-neutral-700">
        + Agregar objeto:
      </span>
      <input
        name="section"
        list="inv-sections"
        placeholder="Sección"
        className={input}
        required
      />
      <datalist id="inv-sections">
        {sections.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <input
        name="name"
        placeholder="Objeto (ej. Plancha)"
        className={input}
        required
      />
      <select name="kind" className={input} defaultValue="check">
        <option value="check">Sí / no</option>
        <option value="count">Cantidad</option>
      </select>
      <button
        type="submit"
        disabled={pending}
        className="rounded bg-green-800 px-3 py-1 text-sm text-white hover:bg-green-900 disabled:opacity-50"
      >
        {pending ? "…" : "Agregar"}
      </button>
      {error && <span className="text-sm text-red-700">{error}</span>}
    </form>
  );
}
