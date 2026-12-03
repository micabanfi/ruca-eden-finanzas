import PagoDeudaForm from "@/components/PagoDeudaForm";
import type { CarlosAnio, DeudaMica, MetodoEgreso, PagoDeuda } from "@/db/deudas";
import { fmtDate, fmtUSD } from "@/lib/format";

const METODOS = [
  "Carlos",
  "Carlos Amex",
  "Alquileres (Santander)",
  "Micaela MP",
  "Micaela (otras)",
  "Santander TC",
  "Cash",
  "Otros",
  "Sin dato",
];

const th = "border-b border-neutral-300 bg-neutral-100 px-2 py-1 text-right font-semibold whitespace-nowrap";
const td = "border-b border-neutral-100 px-2 py-1 text-right tabular-nums whitespace-nowrap";
const usd0 = (n: number) => (n ? fmtUSD(Math.round(n)) : "");

/** Al fondo del dashboard (no se mira seguido): con qué se pagaron los gastos
 *  cada año, cuánto recibió/pagó Carlos y cuánto se le debe a Mica y a Carlos. */
export default function DeudasPanel({
  metodos,
  carlos,
  mica,
  pagos,
  pagosCarlos,
  year,
}: {
  metodos: MetodoEgreso[];
  carlos: CarlosAnio[];
  mica: DeudaMica;
  pagos: PagoDeuda[];
  pagosCarlos: number;
  year: number | null;
}) {
  const years = [...new Set([...metodos.map((m) => m.year), ...carlos.map((c) => c.year)])].sort();
  const cols = METODOS.filter((m) => metodos.some((x) => x.metodo === m));
  const val = (y: number | null, m: string) =>
    metodos.filter((x) => (y === null || x.year === y) && x.metodo === m).reduce((a, x) => a + x.usd, 0);
  const car = (y: number | null) => {
    const rows = carlos.filter((c) => y === null || c.year === y);
    return {
      recibio: rows.reduce((a, c) => a + c.recibio, 0),
      pago: rows.reduce((a, c) => a + c.pago_carlos + c.pago_amex, 0),
    };
  };
  const tot = car(null);
  const deudaCarlos = tot.pago - tot.recibio - pagosCarlos;

  return (
    <section className="space-y-3 rounded border border-neutral-300 bg-white p-3 text-xs">
      <h2 className="text-sm font-semibold text-neutral-800">💸 Plata de Carlos y Mica · métodos de pago de los gastos</h2>

      <div className="grid gap-2 md:grid-cols-2">
        <div className="rounded border border-rose-200 bg-rose-50 p-2">
          <div className="text-neutral-600">Le debemos a <b>Mica</b></div>
          <div className="text-xl font-semibold text-rose-900 tabular-nums">{fmtUSD(mica.total)}</div>
          <div className="mt-1 text-neutral-500">
            {fmtUSD(mica.saldo_inicial)} de &quot;Pagar Micaela&quot; (planilla
            {mica.saldo_fecha ? `, al ${fmtDate(mica.saldo_fecha)}` : ""})
            {" "}+ {fmtUSD(mica.gastos_mp)} en {mica.gastos_mp_n} gastos con Micaela MP desde entonces
            {mica.pagos ? <> − {fmtUSD(mica.pagos)} ya devueltos</> : null}
          </div>
        </div>
        <div className="rounded border border-indigo-200 bg-indigo-50 p-2">
          <div className="text-neutral-600">
            {deudaCarlos >= 0 ? <>Le debemos a <b>Carlos</b></> : <><b>Carlos</b> tiene de más</>}
          </div>
          <div className="text-xl font-semibold text-indigo-900 tabular-nums">{fmtUSD(Math.abs(deudaCarlos))}</div>
          <div className="mt-1 text-neutral-500">
            Pagó {fmtUSD(tot.pago)} en gastos (Carlos + Carlos Amex) − recibió {fmtUSD(tot.recibio)} de
            cobros {pagosCarlos ? <>− {fmtUSD(pagosCarlos)} ya devueltos</> : null}. Desde 2023; lo de
            antes de 2026 sale del texto de la planilla vieja.
          </div>
        </div>
      </div>

      <div className="overflow-auto rounded border border-neutral-200">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${th} text-left`}>Año</th>
              {cols.map((m) => <th key={m} className={th}>{m}</th>)}
              <th className={`${th} border-l border-neutral-300`}>Carlos recibió</th>
              <th className={th}>Carlos pagó (c/Amex)</th>
            </tr>
          </thead>
          <tbody>
            {years.map((y) => {
              const c = car(y);
              return (
                <tr key={y} className={y === year ? "bg-amber-50 font-medium" : "odd:bg-neutral-50"}>
                  <td className={`${td} text-left`}>{y}</td>
                  {cols.map((m) => <td key={m} className={td}>{usd0(val(y, m))}</td>)}
                  <td className={`${td} border-l border-neutral-200`}>{usd0(c.recibio)}</td>
                  <td className={td}>{usd0(c.pago)}</td>
                </tr>
              );
            })}
            <tr className={`font-semibold ${year === null ? "bg-amber-50" : "bg-neutral-100"}`}>
              <td className={`${td} text-left`}>Total</td>
              {cols.map((m) => <td key={m} className={td}>{usd0(val(null, m))}</td>)}
              <td className={`${td} border-l border-neutral-200`}>{usd0(tot.recibio)}</td>
              <td className={td}>{usd0(tot.pago)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <PagoDeudaForm pagos={pagos} />
    </section>
  );
}
