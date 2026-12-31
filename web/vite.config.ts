import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const proxy = {
  "/api": "http://localhost:8000",
  "/sync": { target: "ws://localhost:1234", ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
  build: { chunkSizeWarningLimit: 5000 }, // Monaco is large; it loads only inside a room.
});
