/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}", "!./src/**/*.test.ts", "!./src/test/**"],
  theme: {
    extend: {
      colors: {
        ink: {
          50: "#f5f7fa",
          100: "#e8ecf2",
          200: "#cfd6e1",
          300: "#a7b2c3",
          400: "#7584a0",
          500: "#536180",
          600: "#3d4966",
          700: "#2c3651",
          800: "#1a2238",
          900: "#0b1220",
        },
        brand: {
          50: "#ecfdf5",
          100: "#d1fae5",
          200: "#a7f3d0",
          400: "#34d399",
          500: "#10b981",
          600: "#059669",
          700: "#047857",
          800: "#065f46",
        },
        sos: {
          50: "#fef2f2",
          100: "#fee2e2",
          400: "#f87171",
          500: "#ef4444",
          600: "#dc2626",
          700: "#b91c1c",
        },
      },
      fontFamily: {
        sans: [
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      boxShadow: {
        card: "0 1px 2px rgba(11,18,32,.06), 0 4px 16px -4px rgba(11,18,32,.08)",
        lift: "0 2px 4px rgba(11,18,32,.06), 0 12px 32px -8px rgba(11,18,32,.18)",
      },
      keyframes: {
        "fade-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "scale-in": {
          from: { opacity: "0", transform: "scale(.96)" },
          to: { opacity: "1", transform: "scale(1)" },
        },
        "slide-up": {
          from: { transform: "translateY(100%)" },
          to: { transform: "translateY(0)" },
        },
        pulse_ring: {
          "0%": { transform: "scale(.9)", opacity: ".7" },
          "100%": { transform: "scale(1.6)", opacity: "0" },
        },
        highlight: {
          "0%": { backgroundColor: "rgb(254 226 226)" },
          "100%": { backgroundColor: "transparent" },
        },
      },
      animation: {
        "fade-up": "fade-up .35s cubic-bezier(.2,.8,.2,1) both",
        "fade-in": "fade-in .25s ease-out both",
        "scale-in": "scale-in .2s cubic-bezier(.2,.8,.2,1) both",
        "slide-up": "slide-up .3s cubic-bezier(.2,.8,.2,1) both",
        "pulse-ring": "pulse_ring 1.8s cubic-bezier(.2,.6,.4,1) infinite",
        highlight: "highlight 2.5s ease-out",
      },
    },
  },
  plugins: [],
};
