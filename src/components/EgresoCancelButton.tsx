"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelEgreso, restoreEgreso } from "@/actions/transactions";

/** ✕ para cancelar un egreso (soft-delete, reversible) o "Restaurar" en la
 *  sección de cancelados. Espeja cancelar/restaurar de reservas. */
export default function EgresoCancelButton({
  id,
  label,
  restore = false,
}: {
  id: string;
  label: string | null;
  restore?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function onClick() {
    if (!restore && !window.confirm(`¿Cancelar el egreso "${label ?? ""}"?\nDeja de sumar; lo podés restaurar desde "Egresos cancelados".`))
      return;
    startTransition(async () => {
      const res = restore ? await restoreEgreso(id) : await cancelEgreso(id);
      if (!res.ok) window.alert(res.error ?? "Error");
      router.refresh();
    });
  }

  if (restore)
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs hover:bg-green-50 disabled:opacity-50"
      >
        {pending ? "…" : "Restaurar"}
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      title="Cancelar egreso"
      aria-label="Cancelar egreso"
      className="ml-1 rounded px-1 text-neutral-400 opacity-0 group-hover:opacity-100 hover:bg-red-100 hover:text-red-700 focus:opacity-100 disabled:opacity-50"
    >
      {pending ? "…" : "✕"}
    </button>
  );
}
