"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { fetchBlueRate } from "@/actions/blue";
import { addEgreso } from "@/actions/transactions";
import PaymentMethodField from "@/components/forms/PaymentMethodField";
import { fmtARS, fmtDate } from "@/lib/format";

const input =
  "rounded border border-neutral-300 px-2 py-1 text-sm focus:border-green-700 focus:outline-none";

// Borrador del form en localStorage: si la página se recarga sola (un deploy
// nuevo, un error de red) o el guardado falla, lo tipeado no se pierde.
const DRAFT_KEY = "ruca:egreso-draft";
const DRAFT_FIELDS = ["description", "amount_ars", "notes", "category", "payment_method"] as const;

/** Fecha de hoy en hora LOCAL (toISOString es UTC: después de las 21h en
 *  Argentina ya daba el día siguiente). */
function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** Busca la fila nueva en la tabla de egresos (aparece cuando termina el
 *  refresh), la trae a la vista y la hace destellar. */
function flashRow(id: string, onMissing: () => void) {
  const t0 = Date.now();
  const tick = () => {
    const row = document.querySelector<HTMLTableRowElement>(`tr[data-tx-id="${id}"]`);
    if (row) {
      row.scrollIntoView({ block: "nearest", behavior: "smooth" });
      row.classList.remove("row-flash");
      void row.offsetWidth; // reinicia la animación
      row.classList.add("row-flash");
      setTimeout(() => row.classList.remove("row-flash"), 4000);
      return;
    }
    if (Date.now() - t0 < 10_000) setTimeout(tick, 150);
    else onMissing();
  };
  tick();
}

export default function ExpenseForm({ categories }: { categories: string[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [blue, setBlue] = useState<{ rate: number; source: string } | null>(null);
  const [ars, setArs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [fetchingRate, setFetchingRate] = useState(false);

  const usd = ars && blue?.rate ? ars / blue.rate : null;

  // restaurar borrador al montar
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as Record<string, string>;
      for (const f of DRAFT_FIELDS) {
        const el = form.elements.namedItem(f) as HTMLInputElement | HTMLSelectElement | null;
        if (el && draft[f]) el.value = draft[f];
      }
      // el blue se trae al salir del precio o, si no, al apretar Agregar
    } catch {
      /* sin storage: no pasa nada */
    }
  }, []);

  function saveDraft() {
    const form = formRef.current;
    if (!form) return;
    try {
      const fd = new FormData(form);
      const draft: Record<string, string> = {};
      for (const f of DRAFT_FIELDS) draft[f] = String(fd.get(f) ?? "");
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* ignore */
    }
  }

  async function getRate(): Promise<number | null> {
    setFetchingRate(true);
    try {
      const r = await fetchBlueRate();
      setBlue({ rate: r.rate, source: r.source });
      return r.rate;
    } catch {
      setError("No pude obtener el dólar blue — cargalo a mano");
      return null;
    } finally {
      setFetchingRate(false);
    }
  }

  async function onArsBlur(value: number) {
    setArs(value || null);
    if (!value || blue) return; // fetch once per entry; editable afterwards
    await getRate();
  }

  // onSubmit (no `action={fn}`): con action, React 19 vacía el form al
  // terminar AUNQUE el guardado falle, y se perdía la descripción. Acá se
  // limpia sólo si se guardó de verdad.
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    setError(null);
    setSaved(null);
    startTransition(async () => {
      // si el blue no llegó a cargarse (Enter directo desde el precio), traerlo ahora
      if (!(Number(formData.get("blue_rate")) > 0)) {
        const rate = await getRate();
        if (!rate) return;
        formData.set("blue_rate", String(rate));
      }
      const res = await addEgreso(formData);
      if (!res.ok) {
        setError(`No se guardó: ${res.error ?? "error"}. Lo que cargaste sigue acá, probá de nuevo.`);
        return;
      }
      const date = String(formData.get("date") ?? "");
      const desc = String(formData.get("description") ?? "").trim() || "egreso";
      const amount = fmtARS(Number(formData.get("amount_ars")), 2);
      form.reset();
      // mantener la fecha elegida (se suelen cargar varios del mismo día)
      const dateEl = form.elements.namedItem("date") as HTMLInputElement | null;
      if (dateEl && date) dateEl.value = date;
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      setBlue(null);
      setArs(null);
      setSaved(`✓ Guardado: ${desc} ${amount} (${fmtDate(date)})`);
      setTimeout(() => setSaved(null), 8000);
      router.refresh();
      if (res.id)
        flashRow(res.id, () =>
          setSaved(`✓ Guardado: ${desc} ${amount} — está en ${date.slice(0, 4)}, no en el año que estás viendo`),
        );
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onInput={saveDraft}
      onChange={saveDraft}
      className="flex flex-wrap items-end gap-2 rounded border border-red-200 bg-red-50/50 p-2"
    >
      <span className="w-full text-xs font-semibold text-red-800">Agregar egreso</span>
      <label className="flex flex-col text-xs">
        Fecha
        <input
          type="date"
          name="date"
          required
          defaultValue={todayLocal()}
          className={input}
        />
      </label>
      <label className="flex flex-col text-xs">
        Descripción
        <input type="text" name="description" className={`${input} w-48`} placeholder="lavadero mayo" />
      </label>
      <label className="flex flex-col text-xs">
        Precio (ARS)
        <input
          type="number"
          name="amount_ars"
          step="0.01"
          min="0"
          required
          className={`${input} w-32 text-right`}
          onBlur={(e) => onArsBlur(Number(e.target.value))}
        />
      </label>
      <label className="flex flex-col text-xs">
        Valor blue {fetchingRate && "⏳"}
        {blue?.source === "fallback" && (
          <span className="text-amber-700">(último conocido)</span>
        )}
        <input
          type="number"
          name="blue_rate"
          step="0.01"
          min="0"
          placeholder="auto"
          value={blue?.rate ?? ""}
          onChange={(e) => setBlue({ rate: Number(e.target.value), source: "manual" })}
          className={`${input} w-24 text-right`}
        />
      </label>
      <label className="flex flex-col text-xs">
        Precio blue (USD)
        <input
          type="text"
          readOnly
          tabIndex={-1}
          value={usd ? usd.toFixed(2) : ""}
          className={`${input} w-24 bg-neutral-100 text-right`}
        />
      </label>
      <label className="flex flex-col text-xs">
        Tipo de pago
        <select name="category" required defaultValue="Gastos Varios" className={input}>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <PaymentMethodField inputClass={input} />
      <label className="flex flex-col text-xs">
        Nota
        <input type="text" name="notes" className={`${input} w-40`} />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
      >
        {pending ? "Guardando…" : "Agregar"}
      </button>
      {saved && (
        <span className="rounded bg-green-100 px-2 py-1 text-xs font-medium text-green-800">{saved}</span>
      )}
      {error && (
        <span className="w-full rounded border border-red-400 bg-red-100 px-2 py-1 text-sm font-medium text-red-800">
          ⚠ {error}
        </span>
      )}
    </form>
  );
}
