"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setDiferenciaReserva } from "@/actions/cobros";
import EditableTxCell from "@/components/EditableTxCell";
import EntregaPopup from "@/components/EntregaPopup";
import NotePopup from "@/components/NotePopup";
import type { Tx } from "@/db/transactions";
import { HOLDERS, PAYMENT_METHODS } from "@/lib/catalog";
import { fmtARS, fmtDate, fmtUSD } from "@/lib/format";

const td = "border-b border-neutral-100 px-2 py-1";

/** Lo que entró en pesos, si el cobro fue en pesos: "($794.400)". El precio
 *  de la columna sigue en USD (es el valor del alquiler). */
function Pesos({ t }: { t: Tx }) {
  if (t.currency !== "ARS" || !(Number(t.amount_ars) > 0)) return null;
  return (
    <span className="ml-1 text-neutral-500" title="Pagó en pesos">
      ({fmtARS(t.amount_ars)})
    </span>
  );
}

// holder efectivo: campo nuevo, o inferido del método de pago histórico
// ("gus…" → Gustavo; paypal/airbnb → Paypal, los payouts de Airbnb caen ahí)
export function holderOf(t: Tx): string | null {
  if (t.holder) return t.holder;
  const pm = t.payment_method?.toLowerCase() ?? "";
  if (pm.startsWith("gus")) return "Gustavo";
  if (pm.includes("paypal") || pm.includes("airbnb")) return "Paypal";
  return null;
}

/** Camino de la plata: "Mica → Carlos ✓ 25/11" si se registró la entrega. */
function HolderPath({ t }: { t: Tx }) {
  const holder = holderOf(t);
  // camino histórico en texto (cobros viejos): se muestra tal cual
  if (t.route && !t.entrega_id)
    return (
      <span className="inline-block max-w-44 truncate align-bottom text-amber-900" title={t.route}>
        {t.route}
      </span>
    );
  if (!t.entrega_id) return <span>{holder}</span>;
  const from = t.entrega_holder ?? holder;
  const to = t.entrega_to_holder ?? "Mica";
  return (
    <span className="text-amber-900" title={`${from} se lo dio a ${to} el ${fmtDate(t.entrega_date)}`}>
      {from} → <b>{to}</b> ✓ <span className="text-neutral-400">{fmtDate(t.entrega_date)}</span>
    </span>
  );
}

/** Celda "Lo tiene": editable por doble-click (holder del cobro) y con el "+"
 *  para registrar a quién se le pasó la plata (casi siempre termina en Carlos). */
function LoTieneCell({ t, className = td }: { t: Tx; className?: string }) {
  const holder = holderOf(t);
  return (
    <EditableTxCell id={t.id} field="holder" type="select" options={HOLDERS}
      raw={holder ?? ""} className={`${className} whitespace-nowrap`}
      after={holder && (t.entrega_id || holder !== "Santander")
        ? <EntregaPopup tx={t} holder={holder} /> : undefined}>
      <HolderPath t={t} />
    </EditableTxCell>
  );
}

function MetodoCell({ t, className = td }: { t: Tx; className?: string }) {
  return (
    <EditableTxCell id={t.id} field="payment_method" type="select" options={PAYMENT_METHODS}
      raw={t.payment_method ?? ""} className={`${className} whitespace-nowrap`}>
      {t.payment_method}
    </EditableTxCell>
  );
}

/** Aviso cuando lo cobrado no da el total. Se compara por GRUPO: todas las
 *  reservas del mismo huésped con el mismo checkout (quien alquila varias casas y
 *  paga todo junto). "Está bien" anota la diferencia en esta reserva (descuento
 *  acordado, extra de limpieza, devolución…) y deja de avisar. */
function Mismatch({ txs }: { txs: Tx[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const t0 = txs[0];
  const total = Number(t0.grp_total_usd);
  if (!t0.reservation_id || !(total > 0) || txs.some((t) => t.from_cancelled)) return null;
  const cobrado = Number(t0.grp_cobrado_usd ?? 0);
  const desc = Number(t0.grp_discount_usd ?? 0);
  const ownDesc = Number(t0.res_discount_usd ?? 0);
  const falta = total - desc - cobrado;
  const tol = Math.max(5, total * 0.02);
  const n = t0.grp_n ?? 1;
  const grupo = n > 1 ? ` (${n} cabañas)` : "";
  if (Math.abs(falta) <= tol) {
    // la diferencia aceptada se muestra sólo en la reserva donde se anotó
    return ownDesc ? (
      <span className="ml-1 text-[10px] text-neutral-400"
        title={`Diferencia anotada como OK${grupo}: ${ownDesc > 0 ? "se cobró de menos" : "se cobró de más"}. Detalle en la nota de la reserva.`}>
        {ownDesc > 0 ? "desc." : "extra"} {fmtUSD(Math.abs(ownDesc))}
      </span>
    ) : null;
  }
  return (
    <span className="ml-1 inline-flex items-center gap-1 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950"
      title={`En Alquileres detalle${grupo} da ${fmtUSD(total)}${desc ? ` (con ${fmtUSD(desc)} de diferencia ya aceptada)` : ""}; en Ingresos hay cobrados ${fmtUSD(cobrado)}.`}>
      ⚠{grupo} cobrado {fmtUSD(cobrado)} de {fmtUSD(total - desc)}
      <button type="button" disabled={pending}
        onClick={() => {
          if (!window.confirm(`¿Anotar la diferencia de ${fmtUSD(falta)} como OK (descuento, extra, devolución…)?`)) return;
          startTransition(async () => {
            const r = await setDiferenciaReserva(t0.reservation_id!, Math.round((ownDesc + falta) * 100) / 100);
            if (!r.ok) window.alert(r.error ?? "Error");
            router.refresh();
          });
        }}
        className="rounded bg-white/70 px-1 font-medium hover:bg-white disabled:opacity-50">
        está bien
      </button>
    </span>
  );
}

/** Un cobro en Ingresos Inquilinos = UNA fila por reserva, en la fecha de checkin.
 *  Si tiene varias partes (seña + resto), la fila muestra la suma y el ▸ abre las
 *  partes para editarlas. Si la reserva fue cancelada y se cobró igual, va en rojo. */
export default function IncomeGroupRows({ txs }: { txs: Tx[] }) {
  const [open, setOpen] = useState(false);
  const cancelado = txs.some((t) => t.from_cancelled);
  const rowCls = `group ${cancelado ? "bg-red-50 hover:bg-red-100" : "odd:bg-neutral-50 hover:bg-amber-50"}`;
  const cancelBadge = cancelado && (
    <span className="ml-1 rounded bg-red-200 px-1.5 py-0.5 text-[10px] font-semibold text-red-900"
      title="La reserva se canceló pero igual se cobró (seña/penalidad por cancelar tarde)">
      🚫 canceló · se cobró
    </span>
  );

  if (txs.length === 1) {
    const t = txs[0];
    return (
      <tr className={rowCls}>
        <EditableTxCell id={t.id} field="date" type="date" raw={t.date} className={`${td} whitespace-nowrap`}>
          {fmtDate(t.date)}
        </EditableTxCell>
        <EditableTxCell id={t.id} field="description" raw={t.description ?? ""}
          className={`${td} max-w-56 font-medium`}
          after={<><NotePopup kind="tx" id={t.id} notes={t.notes} label={t.description} />{cancelBadge}<Mismatch txs={txs} /></>}>
          <span className="inline-block max-w-36 truncate align-bottom">{t.description}</span>
          {t.cabin && t.reservation_id && <span className="ml-1 text-neutral-400">({t.cabin})</span>}
          <Pesos t={t} />
        </EditableTxCell>
        <EditableTxCell id={t.id} field="amount_usd" type="number" raw={t.amount_usd ?? ""}
          className={`${td} text-right tabular-nums`}>
          {fmtUSD(t.amount_usd)}
        </EditableTxCell>
        <LoTieneCell t={t} />
        <MetodoCell t={t} />
      </tr>
    );
  }

  // varias partes: la principal es el resto (o la última), la seña va en el detalle
  const main = txs.find((t) => t.part === "resto") ?? txs[txs.length - 1];
  const sum = txs.reduce((a, t) => a + Number(t.amount_usd ?? 0), 0);
  const breakdown = txs
    .map((t) => `${t.part === "sena" ? "seña" : t.part === "resto" ? "resto" : "cobro"} ${fmtUSD(t.amount_usd)}`)
    .join(" + ");
  const holders = [...new Set(txs.map(holderOf).filter(Boolean))];
  return (
    <>
      <tr className={open ? "bg-amber-100/70" : rowCls}>
        <td className={`${td} whitespace-nowrap ${open ? "border-l-4 border-l-amber-400" : ""}`}>
          {fmtDate(main.date)}
        </td>
        <td className={`${td} max-w-56 font-medium`}>
          <button type="button" onClick={() => setOpen(!open)} title="Ver/editar seña y resto"
            className="mr-1 text-neutral-400 hover:text-neutral-700">{open ? "▾" : "▸"}</button>
          <span className="inline-block max-w-32 truncate align-bottom">{main.description}</span>
          {main.cabin && <span className="ml-1 text-neutral-400">({main.cabin})</span>}
          <NotePopup kind="tx" id={main.id} notes={main.notes} label={main.description} />
          {cancelBadge}
          <Mismatch txs={txs} />
        </td>
        <td className={`${td} text-right tabular-nums`} title={breakdown}>{fmtUSD(sum)}</td>
        {holders.length > 1 ? (
          <td className={`${td} whitespace-nowrap`} title="Seña y resto los tiene gente distinta: abrí ▸">
            {holders.join(" / ")}
          </td>
        ) : (
          <LoTieneCell t={main} />
        )}
        <MetodoCell t={main} />
      </tr>
      {/* partes desplegadas: fondo y borde de color para que se note el bloque,
          sangría en el nombre (sin flechas: "marean") y separación al final */}
      {open &&
        txs.map((t, i) => {
          const last = i === txs.length - 1;
          const cell = `px-2 ${i === 0 ? "pt-2" : "pt-1"} ${last ? "pb-3 border-b-2 border-amber-300" : "pb-1"}`;
          return (
            <tr key={t.id} className="bg-amber-50/70 text-neutral-600">
              {/* en las partes, la fecha es cuándo entró la plata (la del checkin
                  ya está en la fila de arriba) */}
              <EditableTxCell id={t.id} field="paid_on" type="date" raw={t.paid_on ?? ""}
                className={`${cell} whitespace-nowrap border-l-4 border-l-amber-400`}>
                {t.paid_on ? (
                  <span title="Cuándo entró la plata">{fmtDate(t.paid_on)}</span>
                ) : (
                  <span className="text-amber-700" title="Falta cuándo entró la plata: doble click para cargarla">¿fecha?</span>
                )}
              </EditableTxCell>
              <td className={`${cell} pl-8`}>
                {t.part === "sena" ? "Seña" : t.part === "resto" ? "Resto" : "Cobro"}
                <Pesos t={t} />
                <NotePopup kind="tx" id={t.id} notes={t.notes} label={t.description} />
              </td>
              <EditableTxCell id={t.id} field="amount_usd" type="number" raw={t.amount_usd ?? ""}
                className={`${cell} text-right tabular-nums`}>
                {fmtUSD(t.amount_usd)}
              </EditableTxCell>
              <LoTieneCell t={t} className={cell} />
              <MetodoCell t={t} className={cell} />
            </tr>
          );
        })}
    </>
  );
}
