import "./style.css";
import { boot } from "./boot";
import { errorMessage } from "./texto";
import { showToast } from "./toast";

// A falha de boot nunca fica muda: sem aviso o usuário só veria uma janela em branco.
boot().catch((err: unknown) => {
  console.error(err);
  showToast(errorMessage(err), "error", 60_000);
});
