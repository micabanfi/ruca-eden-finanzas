"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addPagoDeuda, cancelPagoDeuda } from "@/actions/deudas";
import type { PagoDeuda } from "@/db/deudas";
import { fmtDate, fmtUSD } from "@/lib/format";

const input =
  "rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs focus:border-green-700 focus:outline-none";

/** Registrar que se le devolvió plata a Mica o a Carlos + historial (✕ deshace). */
export default function PagoDeudaForm({ pagos }: { pagos: PagoDeuda[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, onOk?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await action();
      if (!r.ok) {
        setError(r.error ?? "Error");
        return;
      }
      onOk?.();
      router.refresh();
    });
  }

  return (
    <div className="space-y-1">
      <button onClick={() => setOpen(!open)}
        className="rounded bg-neutral-700 px-2 py-0.5 font-medium text-white hover:bg-neutral-800">
        Registrar devolución a Mica / Carlos
      </button>
      {open && (
        <form ref={formRef}
          action={(fd) => run(() => addPagoDeuda(fd), () => { formRef.current?.reset(); setOpen(false); })}
          className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col">
            A quién
            <select name="persona" defaultValue="Mica" className={input}>
              <option>Mica</option>
              <option>Carlos</option>
            </select>
          </label>
          <label className="flex flex-col">
            Fecha
            <input type="date" name="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={input} />
          </label>
          <label className="flex flex-col">
            USD
            <input type="number" name="amount_usd" step="0.01" min="0" required className={`${input} w-24 text-right`} />
          </label>
          <label className="flex grow flex-col">
            Nota
            <input type="text" name="notes" placeholder="ej: $1.000.000 a 1500" className={`${input} min-w-40`} />
          </label>
          <button type="submit" disabled={pending}
            className="rounded bg-green-700 px-3 py-1 font-medium text-white hover:bg-green-800 disabled:opacity-50">
            {pending ? "Guardando…" : "Registrar"}
          </button>
        </form>
      )}
      {pagos.length > 0 && (
        <ul className="text-neutral-500">
          {pagos.map((p) => (
            <li key={p.id} className="tabular-nums">
              {fmtDate(p.date)} · a {p.persona} {fmtUSD(p.amount_usd)}
              {p.notes && <span className="italic"> — {p.notes}</span>}
              <button onClick={() => run(() => cancelPagoDeuda(p.id))} disabled={pending} title="Deshacer"
                className="ml-1 rounded px-1 text-neutral-300 hover:bg-red-100 hover:text-red-700 disabled:opacity-50">✕</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
