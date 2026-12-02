/**
 * Funil de Expectativa — a partir de "quanto você quer vender no mês" +
 * "ticket médio", calcula de trás pra frente quantas vendas, negociações
 * quentes, visitas produtivas e ligações atendidas isso exige (pedido do
 * usuário: vendas = valorTotal ÷ ticketMédio; dali pra cima, cada etapa
 * anterior do funil = etapa seguinte ÷ 0,3). Sempre arredonda pra CIMA —
 * não dá pra fazer "1,5 ligação", só 1 ou 2 — com uma casa de segurança
 * contra ruído de ponto flutuante (ex.: 10/0.3 não pode virar
 * 33.300000000000004 e subir à toa pra 34).
 */

const CONVERSION_RATE = 0.3;
const FLOAT_GUARD = 1e6;

/** Exportado — a tela reaproveita pra alternar "por mês"/"por dia útil" em QUALQUER etapa (ver ConsultantFunnelDisplay), com a mesma regra de arredondamento daqui. */
export function ceilSafe(value: number): number {
  return Math.ceil(Math.round(value * FLOAT_GUARD) / FLOAT_GUARD);
}

export type ExpectationFunnel = {
  /** Quantas vendas fechadas no mês. */
  sales: number;
  /** Quantas negociações quentes (negócios abertos em etapa avançada) precisa manter. */
  hotDeals: number;
  /** Quantas visitas produtivas (presencial/videochamada com o cliente comparecendo) no mês. */
  visits: number;
  /** Quantas ligações ATENDIDAS no mês. */
  calls: number;
  /** Quantas ligações atendidas por dia útil, pra bater `calls` ao longo do mês. */
  callsPerDay: number;
};

export function computeExpectationFunnel(
  targetValue: number,
  averageTicket: number,
  businessDays: number,
): ExpectationFunnel {
  const sales = ceilSafe(targetValue / averageTicket);
  const hotDeals = ceilSafe(sales / CONVERSION_RATE);
  const visits = ceilSafe(hotDeals / CONVERSION_RATE);
  const calls = ceilSafe(visits / CONVERSION_RATE);
  const callsPerDay = ceilSafe(calls / businessDays);
  return { sales, hotDeals, visits, calls, callsPerDay };
}
