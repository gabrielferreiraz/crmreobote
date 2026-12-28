import type { CampaignPerformanceRow } from "@/lib/meta-ads/performance";

/**
 * Soma os totais de todas as campanhas do período pra virar os 6 cards do
 * topo — custo/lead, custo/videochamada, custo/venda e ROI são recalculados a
 * partir dos TOTAIS agregados aqui, não a média das razões por campanha
 * (média de razão engana quando as campanhas têm tamanhos bem diferentes;
 * total sobre total não).
 */
export function aggregatePerformance(rows: CampaignPerformanceRow[]) {
  const agg = rows.reduce(
    (acc, r) => ({
      spend: acc.spend + (r.spend ?? 0),
      hasSpend: acc.hasSpend || r.spend != null,
      leads: acc.leads + r.leads,
      qualifiedLeads: acc.qualifiedLeads + r.qualifiedLeads,
      unqualifiedLeads: acc.unqualifiedLeads + r.unqualifiedLeads,
      noResponseLeads: acc.noResponseLeads + r.noResponseLeads,
      meetingLeads: acc.meetingLeads + r.meetingLeads,
      noShowLeads: acc.noShowLeads + r.noShowLeads,
      won: acc.won + r.won,
      wonValue: acc.wonValue + r.wonValue,
    }),
    {
      spend: 0,
      hasSpend: false,
      leads: 0,
      qualifiedLeads: 0,
      unqualifiedLeads: 0,
      noResponseLeads: 0,
      meetingLeads: 0,
      noShowLeads: 0,
      won: 0,
      wonValue: 0,
    },
  );
  const spend = agg.hasSpend ? agg.spend : null;
  return {
    ...agg,
    spend,
    costPerLead: spend != null && agg.leads > 0 ? spend / agg.leads : null,
    costPerMeeting: spend != null && agg.meetingLeads > 0 ? spend / agg.meetingLeads : null,
    costPerWon: spend != null && agg.won > 0 ? spend / agg.won : null,
    avgWonValue: agg.won > 0 ? agg.wonValue / agg.won : null,
    roi: spend != null && spend > 0 ? (agg.wonValue - spend) / spend : null,
  };
}
