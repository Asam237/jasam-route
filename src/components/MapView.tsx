import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

/** Carte OpenStreetMap (chargée à la demande, uniquement dans le dossier avocat). */
export default function MapView({ lat, lng, accuracy }: { lat: number; lng: number; accuracy?: number | null }) {
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([lat, lng], 16);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap",
    }).addTo(map);
    L.circleMarker([lat, lng], { radius: 9, color: "#fff", weight: 3, fillColor: "#dc2626", fillOpacity: 1 }).addTo(map);
    if (accuracy && accuracy > 15) {
      L.circle([lat, lng], { radius: accuracy, color: "#dc2626", weight: 1, fillOpacity: 0.08 }).addTo(map);
    }
    return () => {
      map.remove();
    };
  }, [lat, lng, accuracy]);

  return <div ref={el} className="h-64 w-full overflow-hidden rounded-2xl bg-ink-100 sm:h-80" role="img" aria-label="Position du conducteur" />;
}
