import "server-only";
import { revalidatePath } from "next/cache";

/**
 * Chame depois de qualquer mudança feita no painel que o cliente enxerga no link de agendamento
 * (preços, serviços, barbeiros, expediente, intervalos, textos, endereço…). Limpa o cache do navegador de quem
 * está logado no painel e garante que a próxima abertura do link do cliente já venha com o dado novo; quem já
 * está com a tela aberta é atualizado pelo <AutoRefresh /> das páginas do cliente.
 */
export function revalidateCustomerPortal() {
  revalidatePath("/portal/[company]", "layout");
  revalidatePath("/agendar");
  revalidatePath("/agendar/[slug]", "page");
}
