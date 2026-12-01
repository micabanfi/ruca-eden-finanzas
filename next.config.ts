import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // node-ical (y sus deps: rrule/moment/luxon) no se llevan bien con el bundler
  // de los server actions (rompe con "e.BigInt is not a function"). Lo dejamos
  // como paquete externo del servidor: se requiere directo de node_modules.
  serverExternalPackages: ["node-ical"],
  // Fotos del Inventario: el navegador las achica (~1600px JPEG) pero dejamos
  // margen sobre el 1MB default. Vercel corta en 4.5MB.
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
