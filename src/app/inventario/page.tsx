import InventarioPanel from "@/components/InventarioPanel";
import { getChecklist, getInventoryItems } from "@/db/inventario";
import { readWithRetry } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export default async function InventarioPage() {
  const [items, checklist] = await Promise.all([
    readWithRetry(() => getInventoryItems()),
    readWithRetry(() => getChecklist()),
  ]);
  return <InventarioPanel items={items} checklist={checklist} />;
}
