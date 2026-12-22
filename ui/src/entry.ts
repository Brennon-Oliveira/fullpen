import { getCurrentWindow } from "@tauri-apps/api/window";

// A sombra do arrasto é uma janela à parte; as demais são janelas de abas. Cada uma carrega só o
// código de que precisa.
const label = getCurrentWindow().label;
if (label === "ghost") void import("./ghostwin");
else void import("./main");
