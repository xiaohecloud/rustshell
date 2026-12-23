import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/terminal.css";
import "./styles/overlays.css";
import "./styles/sftp.css";
import "./styles/editor.css";
import "./styles/seasalt-dawn.css";
import { App } from "./App";
import { getBackend } from "./lib/backend";

async function bootstrap() {
  const container = document.getElementById("root");
  if (!container) throw new Error("Root element not found");
  const backend = await getBackend();
  createRoot(container).render(<App backend={backend} />);
}

void bootstrap();
