"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Atualiza os dados da página em segundo plano, sem exigir que a pessoa recarregue a tela:
 *  - a cada `intervalMs` enquanto a aba está visível (aba esquecida aberta não fica refazendo a página o dia todo);
 *  - ao voltar para a aba/aplicativo, ao ganhar foco, ao voltar a conexão e ao restaurar a página do cache de
 *    "voltar" do navegador (bfcache) — nesses casos só se já passou o intervalo, para não refazer sem necessidade.
 * É o que faz um preço ou horário alterado no painel aparecer sozinho no link que o cliente já deixou aberto.
 */
export function AutoRefresh({ intervalMs = 30000 }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      router.refresh();
    };
    const refreshIfStale = () => {
      if (document.visibilityState === "visible" && Date.now() - last >= Math.min(intervalMs, 5000)) refresh();
    };
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, intervalMs);
    const onPageShow = (event: PageTransitionEvent) => {
      // Página restaurada do cache de "voltar": o conteúdo pode ser de horas atrás — atualiza já.
      if (event.persisted) refresh();
    };
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("focus", refreshIfStale);
    window.addEventListener("online", refreshIfStale);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("focus", refreshIfStale);
      window.removeEventListener("online", refreshIfStale);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [router, intervalMs]);

  return null;
}
