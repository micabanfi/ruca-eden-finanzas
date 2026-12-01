import { readWithRetry, sql } from "@/lib/db";

// Sirve una foto del inventario guardada en la base (bytea). Queda detrás del
// Basic Auth de src/proxy.ts como el resto de la app.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return new Response("Not found", { status: 404 });

  const rows = await readWithRetry(
    () => sql<{ mime: string; data: Buffer }[]>`
      SELECT mime, data FROM inventory_photos WHERE id = ${id}`,
  );
  if (!rows.length) return new Response("Not found", { status: 404 });

  const { mime, data } = rows[0];
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": mime,
      // una foto con un id nunca cambia (se archiva y se sube otra)
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
