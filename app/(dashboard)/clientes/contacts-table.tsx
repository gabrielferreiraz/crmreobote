"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Plus,
  Inbox,
  Loader2,
  Upload,
  Download,
  Search,
  SearchX,
  User,
  Mail,
  Phone,
  Tag,
  Tags,
  Briefcase,
  Building2,
  BadgeDollarSign,
  Hash,
  IdCard,
  Trash2,
  Send,
  History,
  Filter,
  AlertTriangle,
  Paperclip,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge, type BadgeTone } from "@/components/badge";
import { EmptyState } from "@/components/empty-state";
import { Modal } from "@/components/modal";
import { EditContactDialog } from "@/components/edit-contact-dialog";
import { FilterPopover } from "@/components/filter-popover";
import { ColumnFilter } from "@/components/column-filter";
import { LoadingDots } from "@/components/loading-dots";
import { Select } from "@/components/select";
import { FieldError, focusField } from "@/components/field-error";
import { Field } from "@/components/form-field";
import { PhoneInput } from "@/components/phone-input";
import { CurrencyInput } from "@/components/currency-input";
import { BirthDateInput } from "@/components/birth-date-input";
import { sortAlpha } from "@/lib/sort-alpha";
import { DateRangeField } from "@/components/date-range-calendar";
import { Pagination } from "@/components/pagination";
import { CustomFieldsFieldset, type CustomFieldDefinitionInput, type CustomFieldFormValues } from "@/components/custom-fields-fieldset";
import { SelectionBar } from "@/components/selection-bar";
import { BulkActionPopover } from "@/components/bulk-action-popover";
import { SelectPopoverBody } from "@/components/select-popover-body";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ContactConflictNotice, type ContactConflict } from "@/components/contact-conflict-notice";
import { buildListQuickRanges } from "@/lib/date-ranges";
import { brazilDateStringToUTC, brazilEndOfDayUTC } from "@/lib/timezone";
import { countBulkFailures, settleBulkRequests } from "@/lib/bulk-fetch";
import { requestJson } from "@/lib/client-request";
import { sortSelfFirst } from "@/lib/sort-self-first";
import { usePersistedFilters } from "@/lib/use-persisted-filters";
import { NO_JOB_TITLE, NO_RESPONSAVEL, ESTADOS_BR, type EnrichedContact } from "@/lib/contacts/constants";
import { validatePhoneField } from "@/lib/phone-normalize";
import { birthDateInputError, parseBirthDateInput } from "@/lib/birth-date";
import { useCepAutofill } from "@/lib/use-cep-autofill";
import { trackUse } from "@/lib/feature-usage/track";
import { formatCurrency } from "@/lib/format";
import { useDesktopViewport } from "@/lib/use-desktop-viewport";
import { LazyDialogLoading } from "@/components/lazy-dialog-loading";
import { SendExtraDocumentsDialog } from "@/components/deal-registration/send-extra-documents";

const ContactImportDialog = dynamic(
  () => import("@/components/contact-import-dialog").then((mod) => mod.ContactImportDialog),
  { loading: LazyDialogLoading },
);
const ImportHistoryDialog = dynamic(
  () => import("@/components/import-history-dialog").then((mod) => mod.ImportHistoryDialog),
  { loading: LazyDialogLoading },
);
const SendLeadsDialog = dynamic(
  () => import("@/components/send-leads-dialog").then((mod) => mod.SendLeadsDialog),
  { loading: LazyDialogLoading },
);

const QUICK_RANGES = buildListQuickRanges();
const SEARCH_DEBOUNCE_MS = 300;
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 500, 1000];
const DEFAULT_PAGE_SIZE = 50;

// Precisa bater EXATAMENTE com o objeto passado pra usePersistedFilters logo
// abaixo (mesmos campos, mesmos valores iniciais dos useState) — é contra
// isso que o filtro restaurado do localStorage é comparado pra decidir se a
// 1ª busca pós-hidratação pode ser pulada (ver o efeito de busca principal).
// Mesmo padrão de LISTA_DEFAULT_FILTERS_JSON em pipeline/deals-list.tsx.
const CLIENTES_DEFAULT_FILTERS_JSON = JSON.stringify({
  search: "",
  sourceFilter: "",
  jobTitleFilter: "",
  tagFilter: "",
  responsavelFilter: "",
  stateFilter: "",
  cityFilter: "",
  dealValueMin: "",
  dealValueMax: "",
  groupNumberFilter: "",
  onlyWithDeals: false,
  onlyWonDeals: false,
  hasEmailFilter: "",
  hasWhatsappFilter: "",
  registeredFrom: "",
  registeredTo: "",
  updatedFrom: "",
  updatedTo: "",
  pageSize: DEFAULT_PAGE_SIZE,
});

// Cor emprestada da marca de quem a origem representa, puxando do mesmo
// Badge usado no resto do sistema (ver components/badge.tsx) — origem sem
// marca reconhecida (ex.: uma criada em Configurações → Origens) cai no
// neutro padrão.
const SOURCE_TONE: Record<string, BadgeTone> = {
  FACEBOOK: "blue",
  INSTAGRAM: "pink",
  "INDICAÇÃO": "success",
};

type Contact = EnrichedContact;

type MemberOption = { id: string; name: string };

type PipelineOption = { id: string; name: string; isDefault: boolean; firstStageId: string };

export function ContactsTable({
  initialContacts,
  initialTotalCount,
  isOwner,
  isManager,
  canFilterByConsultant,
  sources,
  jobTitles,
  availableTags,
  members,
  currentUserId,
  pipelines,
  customFields,
}: {
  initialContacts: Contact[];
  initialTotalCount: number;
  isOwner: boolean;
  isManager: boolean;
  /** Filtro "Todos os consultores": todo papel que não é Consultor (Supervisor inclusive). */
  canFilterByConsultant: boolean;
  sources: { id: string; label: string }[];
  jobTitles: { id: string; label: string }[];
  /** Todas as tags já usadas na organização (ver getDistinctContactTags) —
   * o filtro de Tag mostra essa lista ao ser aberto. */
  availableTags: string[];
  members: MemberOption[];
  /** Pra "Eu" aparecer sempre em primeiro no filtro de Responsável (ver lib/sort-self-first.ts). */
  currentUserId?: string;
  pipelines: PipelineOption[];
  customFields: CustomFieldDefinitionInput[];
}) {
  const router = useRouter();
  const desktop = useDesktopViewport();

  const [contacts, setContacts] = useState(initialContacts);
  const [totalCount, setTotalCount] = useState(initialTotalCount);
  const [loading, setLoading] = useState(false);
  const [loadedAvailableTags, setLoadedAvailableTags] = useState<string[]>([]);
  const [tagsLoading, setTagsLoading] = useState(false);
  const tagsLoadedRef = useRef(false);
  const tagsRequestRef = useRef<Promise<void> | null>(null);
  const tagsAbortRef = useRef<AbortController | null>(null);
  const tagsMountedRef = useRef(true);
  // false só durante a janela entre montar e a 1ª busca pós-restauração do
  // localStorage terminar (ver usePersistedFilters abaixo) — sem isso, quem
  // volta pra esta tela com um filtro salvo via localStorage via TODOS os
  // contatos (initialContacts, sem filtro nenhum — o servidor não sabe do
  // localStorage) por um instante, até a busca filtrada terminar e trocar a
  // lista debaixo do usuário. Mesmo padrão de filtersReady em
  // pipeline/deals-list.tsx.
  const [filtersReady, setFiltersReady] = useState(false);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importHistoryOpen, setImportHistoryOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [source, setSource] = useState("");
  const [company, setCompany] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [birthDateError, setBirthDateError] = useState<string | null>(null);
  // Erros de campo obrigatório do "Novo contato" (ver handleSubmit) — o botão Criar não fica
  // mais desabilitado em silêncio quando falta algo (achado M3 do relatório de QA).
  const [nameError, setNameError] = useState<string | null>(null);
  const [jobTitleError, setJobTitleError] = useState<string | null>(null);
  // Mensagem do servidor/conflito costuma cair abaixo da dobra do modal longo — rola até ela.
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [zipCode, setZipCode] = useState("");
  const [address, setAddress] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [addressComplement, setAddressComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [tags, setTags] = useState("");
  const [responsavelId, setResponsavelId] = useState("");
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldFormValues>({});
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [whatsappError, setWhatsappError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ContactConflict | null>(null);
  useEffect(() => {
    if (conflict || error) feedbackRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [conflict, error]);
  useEffect(() => {
    tagsMountedRef.current = true;
    return () => {
      tagsMountedRef.current = false;
      tagsAbortRef.current?.abort();
    };
  }, []);
  const [claiming, setClaiming] = useState(false);
  const cepAutofillFields = useMemo(
    () => ({
      setZipCode,
      address,
      setAddress,
      neighborhood,
      setNeighborhood,
      city,
      setCity,
      state,
      setState,
    }),
    [address, neighborhood, city, state],
  );
  const cepAutofill = useCepAutofill(zipCode, cepAutofillFields);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [jobTitleFilter, setJobTitleFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [responsavelFilter, setResponsavelFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [dealValueMin, setDealValueMin] = useState("");
  const [dealValueMax, setDealValueMax] = useState("");
  const [groupNumberFilter, setGroupNumberFilter] = useState("");
  const [onlyWithDeals, setOnlyWithDeals] = useState(false);
  // "Apenas com negócios ganhos": quem tem venda ganha pode mandar documentos a mais ao administrativo.
  const [onlyWonDeals, setOnlyWonDeals] = useState(false);
  const [docsDeal, setDocsDeal] = useState<{ dealId: string; client: string } | null>(null);
  // Filtro rápido de coluna (ver ColumnFilter no cabeçalho da tabela) — "" =
  // não filtra, "yes"/"no" = só com/sem o campo preenchido.
  const [hasEmailFilter, setHasEmailFilter] = useState<"" | "yes" | "no">("");
  const [hasWhatsappFilter, setHasWhatsappFilter] = useState<"" | "yes" | "no">("");
  const [registeredFrom, setRegisteredFrom] = useState("");
  const [registeredTo, setRegisteredTo] = useState("");
  // "Última atualização" (Contact.updatedAt) — separado de "Cadastrado em" de
  // propósito: pedido pra conferir o que uma importação acabou de mexer, e
  // esses contatos são justamente ANTIGOS (entraram há meses) que acabaram de
  // ser atualizados com os dados da planilha nova.
  const [updatedFrom, setUpdatedFrom] = useState("");
  const [updatedTo, setUpdatedTo] = useState("");
  const [dateFilterOpen, setDateFilterOpen] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  // Diferente de bulkError (vermelho, "algo deu errado") — usado por
  // applyCreateDeals pra avisar quantos contatos já tinham negócio aberto e
  // foram ignorados. Não é uma falha, é o comportamento esperado (ver
  // skipIfOpenDealExists em app/api/deals/route.ts), então não faz sentido
  // pintar de vermelho.
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const [sendLeadsOpen, setSendLeadsOpen] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  // Contatos selecionados que ainda têm negócio (ver POST
  // /api/contacts/deals-check) — não-null abre o modal de aviso com o
  // "Apagar mesmo assim". Resposta da checagem, nunca do que a lista achava.
  const [dealsBlock, setDealsBlock] = useState<ContactsWithDeals[] | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // Lembra o filtro usado da última vez nesta tela (F5, fechar a aba e
  // voltar, ou navegar pra outra tela e voltar) — ver lib/use-persisted-filters.ts.
  const persistedFilterValues = { search, sourceFilter, jobTitleFilter, tagFilter, responsavelFilter, stateFilter, cityFilter, dealValueMin, dealValueMax, groupNumberFilter, onlyWithDeals, onlyWonDeals, hasEmailFilter, hasWhatsappFilter, registeredFrom, registeredTo, updatedFrom, updatedTo, pageSize };
  const { hydrated } = usePersistedFilters(
    "clientes",
    persistedFilterValues,
    (saved) => {
      if (saved.search !== undefined) setSearch(saved.search);
      if (saved.sourceFilter !== undefined) setSourceFilter(saved.sourceFilter);
      if (saved.jobTitleFilter !== undefined) setJobTitleFilter(saved.jobTitleFilter);
      if (saved.tagFilter !== undefined) setTagFilter(saved.tagFilter);
      if (saved.responsavelFilter !== undefined) setResponsavelFilter(saved.responsavelFilter);
      if (saved.stateFilter !== undefined) setStateFilter(saved.stateFilter);
      if (saved.cityFilter !== undefined) setCityFilter(saved.cityFilter);
      if (saved.dealValueMin !== undefined) setDealValueMin(saved.dealValueMin);
      if (saved.dealValueMax !== undefined) setDealValueMax(saved.dealValueMax);
      if (saved.groupNumberFilter !== undefined) setGroupNumberFilter(saved.groupNumberFilter);
      if (saved.onlyWithDeals !== undefined) setOnlyWithDeals(saved.onlyWithDeals);
      if (saved.onlyWonDeals !== undefined) setOnlyWonDeals(saved.onlyWonDeals);
      if (saved.hasEmailFilter !== undefined) setHasEmailFilter(saved.hasEmailFilter);
      if (saved.hasWhatsappFilter !== undefined) setHasWhatsappFilter(saved.hasWhatsappFilter);
      if (saved.registeredFrom !== undefined) setRegisteredFrom(saved.registeredFrom);
      if (saved.registeredTo !== undefined) setRegisteredTo(saved.registeredTo);
      if (saved.updatedFrom !== undefined) setUpdatedFrom(saved.updatedFrom);
      if (saved.updatedTo !== undefined) setUpdatedTo(saved.updatedTo);
      if (saved.pageSize !== undefined) setPageSize(saved.pageSize);
    },
  );

  // 1ª renderização já tem os dados certos (vieram prontos do servidor,
  // página 1, sem filtro) — sem essa guarda, esse efeito dispararia uma
  // busca redundante assim que montasse. `initialContacts` entra nas
  // dependências porque sua referência muda a cada `router.refresh()`
  // (novo contato criado, ação em massa, importação) — funciona como sinal
  // de "algo mudou, busque a página/filtro atual de novo".
  const skipNextFetch = useRef(true);
  const totalFilterKeyRef = useRef("");
  const initialPayloadRef = useRef(initialContacts);

  // Monta só os parâmetros de FILTRO (sem paginação) — reaproveitado tanto
  // pelo fetch da página quanto pelo link de exportar, pra exportar sempre
  // bater exatamente com o que a tela está mostrando, nunca a carteira
  // inteira sem filtro nenhum.
  const buildFilterParams = () => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (sourceFilter) params.set("source", sourceFilter);
    if (jobTitleFilter) params.set("jobTitle", jobTitleFilter);
    if (tagFilter) params.set("tag", tagFilter);
    if (responsavelFilter) params.set("responsavelId", responsavelFilter);
    if (stateFilter) params.set("state", stateFilter);
    if (cityFilter) params.set("city", cityFilter);
    if (dealValueMin) params.set("dealValueMin", dealValueMin);
    if (dealValueMax) params.set("dealValueMax", dealValueMax);
    if (groupNumberFilter.trim()) params.set("groupNumber", groupNumberFilter.trim());
    if (onlyWithDeals) params.set("onlyWithDeals", "1");
    if (onlyWonDeals) params.set("dealStatus", "WON");
    if (hasEmailFilter) params.set("hasEmail", hasEmailFilter);
    if (hasWhatsappFilter) params.set("hasWhatsapp", hasWhatsappFilter);
    if (registeredFrom) params.set("registeredFrom", brazilDateStringToUTC(registeredFrom).toISOString());
    if (registeredTo) params.set("registeredTo", brazilEndOfDayUTC(registeredTo).toISOString());
    if (updatedFrom) params.set("updatedFrom", brazilDateStringToUTC(updatedFrom).toISOString());
    if (updatedTo) params.set("updatedTo", brazilEndOfDayUTC(updatedTo).toISOString());
    return params;
  };

  useEffect(() => {
    // Espera a restauração do localStorage terminar (ver usePersistedFilters
    // acima) antes de decidir buscar ou não — decidir com base no valor
    // ainda-não-restaurado é o que fazia essa 1ª busca pós-restauração ficar
    // refém de um outro efeito disparar por acaso, deixando a tela presa
    // mostrando os dados SEM filtro até o usuário mexer no filtro de novo
    // manualmente. Mesmo padrão de pipeline/deals-list.tsx.
    if (!hydrated) return;
    if (skipNextFetch.current) {
      skipNextFetch.current = false;
      // Só pula esta 1ª busca se o que foi restaurado (ou a ausência de
      // qualquer coisa salva) bate exatamente com o que o servidor já usou
      // pra montar initialContacts — senão os dados iniciais (sem filtro
      // local nenhum) ficam desatualizados pra sempre.
      if (JSON.stringify(persistedFilterValues) === CLIENTES_DEFAULT_FILTERS_JSON) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setFiltersReady(true);
        return;
      }
    }
    // AbortController (não só uma flag `cancelled`): sair da tela no meio do
    // carregamento precisa DERRUBAR a requisição, não apenas ignorar a
    // resposta. Esta é a consulta mais cara do sistema (ver
    // lib/contacts/list-query.ts); sem o abort, clicar em Clientes e trocar
    // pra Pipeline antes de carregar deixava o Postgres terminando uma
    // consulta que ninguém mais ia olhar, disputando o mesmo pool com a tela
    // que a pessoa realmente quer ver. A navegação do Next já é
    // interrompível (ver app/(dashboard)/loading.tsx); isto faz o
    // cancelamento valer no fio também.
    const controller = new AbortController();
    setLoading(true);
    const params = buildFilterParams();
    const totalFilterKey = params.toString();
    const serverPayloadChanged = initialPayloadRef.current !== initialContacts;
    initialPayloadRef.current = initialContacts;
    const includeTotal = serverPayloadChanged || totalFilterKeyRef.current !== totalFilterKey;
    if (!includeTotal) params.set("includeTotal", "0");
    params.set("skip", String((page - 1) * pageSize));
    params.set("limit", String(pageSize));

    fetch(`/api/contacts?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const data: Contact[] = await res.json();
        setContacts(data);
        const totalHeader = res.headers.get("X-Total-Count");
        if (totalHeader !== null) {
          setTotalCount(Number(totalHeader));
          totalFilterKeyRef.current = totalFilterKey;
        }
      })
      // Abort não é erro (ver isAbortError) — e qualquer outra falha já era
      // silenciosa aqui antes, mantendo a última lista boa na tela.
      .catch(() => {})
      .finally(() => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setFiltersReady(true);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, page, pageSize, debouncedSearch, sourceFilter, jobTitleFilter, tagFilter, responsavelFilter, stateFilter, cityFilter, dealValueMin, dealValueMax, groupNumberFilter, onlyWithDeals, onlyWonDeals, hasEmailFilter, hasWhatsappFilter, registeredFrom, registeredTo, updatedFrom, updatedTo, initialContacts]);

  // Junta a lista editável (Configurações → Origens) com qualquer valor
  // visto na página atual — cobre valor "antigo" que só apareceria depois de
  // navegar pra outra página, mas evita uma consulta extra só pra isso.
  const sourceOptions = useMemo(() => {
    const set = new Set(sources.map((s) => s.label));
    for (const c of contacts) if (c.source) set.add(c.source);
    return sortAlpha(Array.from(set), (s) => s);
  }, [contacts, sources]);

  // Mesmo raciocínio do sourceOptions acima.
  const jobTitleOptions = useMemo(() => {
    const set = new Set(jobTitles.map((j) => j.label));
    for (const c of contacts) if (c.jobTitle) set.add(c.jobTitle);
    return sortAlpha(Array.from(set), (j) => j);
  }, [contacts, jobTitles]);

  // availableTags já vem do servidor com TODAS as tags da organização (ver
  // getDistinctContactTags) — diferente de source/jobTitle, não dá pra
  // montar essa lista só com os contatos carregados na tela (uma tag usada
  // só em contato de outra página nunca apareceria). Ainda junta com o que
  // está carregado agora por segurança: cobre uma tag criada agora mesmo
  // (bulk "Etiquetar") que ainda não voltou nesse array do servidor.
  const tagOptions = useMemo(() => {
    const set = new Set([...availableTags, ...loadedAvailableTags]);
    for (const c of contacts) for (const t of c.tags) set.add(t);
    return sortAlpha(Array.from(set), (t) => t);
  }, [contacts, availableTags, loadedAvailableTags]);

  function loadAvailableTags() {
    if (tagsLoadedRef.current || tagsRequestRef.current) return;
    const controller = new AbortController();
    tagsAbortRef.current = controller;
    setTagsLoading(true);
    tagsRequestRef.current = fetch("/api/contacts/tag-options", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("tags");
        const data = (await res.json()) as { tags?: string[] };
        if (!tagsMountedRef.current) return;
        setLoadedAvailableTags(Array.isArray(data.tags) ? data.tags : []);
        tagsLoadedRef.current = true;
      })
      .catch(() => {
        // O filtro continua com as tags da pagina atual e tenta de novo ao abrir.
      })
      .finally(() => {
        tagsRequestRef.current = null;
        if (tagsMountedRef.current) setTagsLoading(false);
      });
  }

  // "Eu" sempre em primeiro no filtro de Responsável; o resto em ordem alfabética.
  const orderedMembers = useMemo(
    () => sortSelfFirst(sortAlpha(members, (m) => m.name), currentUserId),
    [members, currentUserId],
  );

  const hasFilters =
    !!sourceFilter ||
    !!jobTitleFilter ||
    !!tagFilter ||
    !!responsavelFilter ||
    !!stateFilter ||
    !!cityFilter ||
    !!dealValueMin ||
    !!dealValueMax ||
    !!groupNumberFilter ||
    onlyWithDeals ||
    onlyWonDeals ||
    !!hasEmailFilter ||
    !!hasWhatsappFilter ||
    !!registeredFrom ||
    !!registeredTo ||
    !!updatedFrom ||
    !!updatedTo;
  // Busca por texto também "filtra" pra fins de mostrar a contagem certa no
  // cabeçalho — sem isso, digitar algo na busca não bastava pra trocar "na
  // sua carteira" (o total INTEIRO da organização) por "encontrada(s)" (o
  // total já filtrado pelo termo digitado).
  const hasActiveFilter = hasFilters || !!debouncedSearch;

  function clearFilters() {
    setSourceFilter("");
    setJobTitleFilter("");
    setTagFilter("");
    setResponsavelFilter("");
    setStateFilter("");
    setCityFilter("");
    setDealValueMin("");
    setDealValueMax("");
    setGroupNumberFilter("");
    setOnlyWithDeals(false);
    setOnlyWonDeals(false);
    setHasEmailFilter("");
    setHasWhatsappFilter("");
    setRegisteredFrom("");
    setRegisteredTo("");
    setUpdatedFrom("");
    setUpdatedTo("");
    setPage(1);
  }

  const selectedContactIds = useMemo(
    () => contacts.filter((c) => selectedIds.has(c.id)).map((c) => c.id),
    [contacts, selectedIds],
  );
  // Pra avisar em SendLeadsDialog (ver comentário lá) quando a seleção
  // inclui contato que já tem negócio — a tela foi desenhada pra prospecção
  // de quem AINDA não tem negócio nenhum (ver doc-comment do componente),
  // então mandar prospecção pra quem já tem é o "não faz sentido" relatado.
  // `_count.deals` conta QUALQUER negócio (aberto, ganho ou perdido) — não
  // é um match perfeito de "tem negócio ABERTO agora" (exigiria uma consulta
  // à parte), mas já é um sinal forte o bastante pra avisar, sem custo de
  // rede extra (o dado já veio junto na lista).
  const selectedContactsWithDealHistory = useMemo(
    () => contacts.filter((c) => selectedIds.has(c.id) && c._count.deals > 0).length,
    [contacts, selectedIds],
  );
  const allSelected = contacts.length > 0 && contacts.every((c) => selectedIds.has(c.id));

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      if (allSelected) {
        const next = new Set(prev);
        for (const c of contacts) next.delete(c.id);
        return next;
      }
      const next = new Set(prev);
      for (const c of contacts) next.add(c.id);
      return next;
    });
  }

  function toggleSelect(id: string, shiftKey?: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const isSelecting = !next.has(id);

      if (isSelecting) {
        next.add(id);
      } else {
        next.delete(id);
      }

      if (shiftKey && lastSelectedId && lastSelectedId !== id) {
        const lastIndex = contacts.findIndex((c) => c.id === lastSelectedId);
        const currentIndex = contacts.findIndex((c) => c.id === id);
        if (lastIndex !== -1 && currentIndex !== -1) {
          const start = Math.min(lastIndex, currentIndex);
          const end = Math.max(lastIndex, currentIndex);

          for (let i = start; i <= end; i++) {
            const contactId = contacts[i].id;
            if (isSelecting) {
              next.add(contactId);
            } else {
              next.delete(contactId);
            }
          }
        }
      }

      if (isSelecting) {
        setLastSelectedId(id);
      } else if (lastSelectedId === id) {
        setLastSelectedId(null);
      }

      return next;
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setBulkError(null);
  }

  async function applyBulkField(field: "jobTitle" | "source" | "responsavelId", value: string) {
    setBulkBusy(true);
    setBulkError(null);
    try {
      const failures = await countBulkFailures(
        selectedContactIds.map((id) => () =>
          fetch(`/api/contacts/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [field]: field === "responsavelId" ? value || null : value }),
          }),
        ),
      );
      if (failures > 0) {
        setBulkError("Alguns contatos não puderam ser atualizados.");
      }
      clearSelection();
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  async function applyBulkTag(tag: string) {
    const clean = tag.trim();
    if (!clean) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const failures = await countBulkFailures(
        contacts
          .filter((c) => selectedIds.has(c.id))
          .map((c) => () =>
            fetch(`/api/contacts/${c.id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tags: c.tags.includes(clean) ? c.tags : [...c.tags, clean] }),
            }),
          ),
      );
      if (failures > 0) {
        setBulkError("Alguns contatos não puderam ser atualizados.");
      }
      clearSelection();
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  // Antes de confirmar qualquer coisa: algum selecionado tem negócio? O
  // DELETE recusa contato com negócio, e a tela antes só dizia "alguns não
  // puderam ser apagados" (numa linha fora de vista) — agora a pessoa vê
  // quais e de quem são, e decide.
  async function startBulkDelete() {
    setBulkBusy(true);
    setBulkError(null);
    const res = await requestJson<{ contacts: ContactsWithDeals[] }>(
      "/api/contacts/deals-check",
      { method: "POST", json: { ids: selectedContactIds } },
      { silent: true, errorMessage: "Não foi possível conferir os negócios desses contatos." },
    );
    setBulkBusy(false);
    if (!res.ok) {
      setBulkError(res.error);
      return;
    }
    if (res.data.contacts.length > 0) setDealsBlock(res.data.contacts);
    else setConfirmBulkDelete(true);
  }

  async function bulkDelete(withDeals = false) {
    setBulkBusy(true);
    setBulkError(null);
    try {
      const failures = await countBulkFailures(
        selectedContactIds.map((id) => () =>
          fetch(`/api/contacts/${id}${withDeals ? "?withDeals=1" : ""}`, { method: "DELETE" }),
        ),
      );
      if (failures > 0) {
        setBulkError(
          failures === selectedContactIds.length
            ? "Nenhum contato foi apagado. Atualize a página e tente de novo."
            : `${failures} contato${failures === 1 ? "" : "s"} não pôde${failures === 1 ? "" : "ram"} ser apagado${failures === 1 ? "" : "s"}.`,
        );
      }
      if (failures < selectedContactIds.length) trackUse("clientes.massa.apagar");
      clearSelection();
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  // Um negócio por contato selecionado, na primeira etapa do funil escolhido —
  // sem valor (fica pra editar depois) e sem responsável no corpo: omitir
  // ownerId faz o negócio herdar o responsável de cada contato (ver
  // app/api/deals/route.ts), que é o certo aqui, já que a seleção pode
  // misturar clientes de vários consultores. Até 11/2026 isso caía no
  // rodízio e espalhava os negócios por quem tinha menos fila — foi o que
  // mandou uma leva inteira de clientes de um consultor pra outras pessoas.
  //
  // skipIfOpenDealExists: true — pedido explícito (relato do usuário: "há um
  // botão de criar negócio, porém não faz sentido, já tem um negócio").
  // Sem isso, selecionar uma leva de contatos e clicar "Criar negócio"
  // criava um SEGUNDO negócio pra quem já estava em andamento em algum
  // funil, silenciosamente — mesma regra que a importação por planilha e a
  // resposta automática de campanha já seguem (pular, nunca duplicar). Não
  // usa countBulkFailures aqui (só conta falha/sucesso) porque precisa
  // distinguir "criado" de "pulado por já ter negócio" — os dois são
  // sucesso HTTP (200), só o corpo da resposta diferencia.
  async function applyCreateDeals(pipelineId: string) {
    const pipeline = pipelines.find((p) => p.id === pipelineId);
    if (!pipeline) return;
    setBulkBusy(true);
    setBulkError(null);
    setBulkNotice(null);
    try {
      const results = await settleBulkRequests(
        selectedContactIds.map((id) => async () => {
          const res = await fetch("/api/deals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pipelineId, stageId: pipeline.firstStageId, contactId: id, skipIfOpenDealExists: true }),
          });
          if (!res.ok) throw new Error("failed");
          const data = await res.json().catch(() => ({}));
          return data.skipped ? "skipped" : "created";
        }),
      );
      const failures = results.filter((r) => r.status === "rejected").length;
      const skipped = results.filter((r) => r.status === "fulfilled" && r.value === "skipped").length;
      const created = results.filter((r) => r.status === "fulfilled" && r.value === "created").length;
      if (created > 0) trackUse("clientes.massa.negocio");

      if (failures > 0) {
        setBulkError("Alguns negócios não puderam ser criados.");
      } else if (skipped > 0) {
        setBulkNotice(
          created > 0
            ? `${created} negócio${created === 1 ? "" : "s"} criado${created === 1 ? "" : "s"} — ${skipped} contato${skipped === 1 ? "" : "s"} já tinha${skipped === 1 ? "" : "m"} negócio em andamento e ${skipped === 1 ? "foi ignorado" : "foram ignorados"}.`
            : `Nenhum negócio criado — ${skipped === 1 ? "o contato selecionado já tinha" : "todos os contatos selecionados já tinham"} negócio em andamento.`,
        );
      }
      clearSelection();
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  // Extraído do handleSubmit pra poder reenviar exatamente os mesmos dados
  // do formulário quando "Assumir este contato" é clicado (claimContactId a
  // mais é a única diferença) — ver ContactConflictNotice.
  function buildContactPayload(claimContactId?: string) {
    return {
      name,
      email: email || undefined,
      phone: phone || undefined,
      whatsapp: whatsapp || undefined,
      source: source || undefined,
      company: company || undefined,
      jobTitle: jobTitle || undefined,
      birthDate: parseBirthDateInput(birthDate) || undefined,
      zipCode: zipCode || undefined,
      address: address || undefined,
      addressNumber: addressNumber || undefined,
      addressComplement: addressComplement || undefined,
      neighborhood: neighborhood || undefined,
      city: city || undefined,
      state: state || undefined,
      tags: tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      responsavelId: responsavelId || undefined,
      customFieldValues,
      ...(claimContactId ? { claimContactId } : {}),
    };
  }

  async function submitContact(claimContactId?: string) {
    const res = await fetch("/api/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildContactPayload(claimContactId)),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.conflict) {
        setConflict(data.conflict as ContactConflict);
      } else {
        setError(data.error ?? "Erro ao criar contato");
      }
      return false;
    }
    return true;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Valida formato dos campos de telefone/data de nascimento no cliente antes de bater na API
    const phoneErr = validatePhoneField(phone, "phone");
    const waErr = validatePhoneField(whatsapp, "whatsapp");
    const birthDateErr = birthDateInputError(birthDate);
    setPhoneError(phoneErr);
    setWhatsappError(waErr);
    setBirthDateError(birthDateErr);
    // Obrigatórios: valida AQUI (não desabilita o botão) pra dizer o que falta e levar o foco lá.
    const nameErr = name.trim() ? null : "Informe o nome do contato.";
    const jobTitleErr = jobTitle ? null : "Selecione o cargo — é essencial pra achar o lead certo depois.";
    setNameError(nameErr);
    setJobTitleError(jobTitleErr);
    if (nameErr) return focusField("new-contact-name");
    if (jobTitleErr) return focusField("new-contact-job-title");
    if (phoneErr || waErr || birthDateErr) return;

    setCreating(true);
    setError(null);
    setConflict(null);

    const ok = await submitContact();
    setCreating(false);
    if (!ok) return;
    trackUse("clientes.contato.novo");

    resetContactForm();
    router.refresh();
  }

  async function handleClaim() {
    if (!conflict) return;
    setClaiming(true);
    setError(null);
    const ok = await submitContact(conflict.contactId);
    setClaiming(false);
    if (!ok) return;
    trackUse("leads.assumir");

    setConflict(null);
    resetContactForm();
    router.refresh();
  }

  function resetContactForm() {
    setOpen(false);
    setName("");
    setEmail("");
    setPhone("");
    setWhatsapp("");
    setSource("");
    setCompany("");
    setJobTitle("");
    setBirthDate("");
    setBirthDateError(null);
    setNameError(null);
    setJobTitleError(null);
    setZipCode("");
    setAddress("");
    setAddressNumber("");
    setAddressComplement("");
    setNeighborhood("");
    setCity("");
    setState("");
    setTags("");
    setResponsavelId("");
    setCustomFieldValues({});
  }

  return (
    // flex h-full min-h-0 flex-col (não mais space-y-4 solto): /clientes
    // entrou em APP_SHELL_ROUTES (ver app-main.tsx) — quem rola agora é só o
    // bloco da lista logo abaixo (min-h-0 flex-1 overflow-y-auto), não a
    // página inteira. Cabeçalho/filtros ficam de fora do scroll (tamanho
    // natural) e a paginação (mais embaixo) vira rodapé fixo, sempre à
    // vista — mesmo padrão já usado em pipeline/deals-list.tsx. gap-4 no
    // lugar de space-y-4 dá o mesmo respiro entre os blocos dentro de flex.
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Clientes</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {hasActiveFilter ? (
            <>
              <strong className="font-bold text-neutral-900 dark:text-neutral-100">{totalCount}</strong>{" "}
              {totalCount === 1 ? "conta encontrada" : "contas encontradas"} com o filtro atual
            </>
          ) : (
            <>
              <strong className="font-bold text-neutral-900 dark:text-neutral-100">{totalCount}</strong>{" "}
              {totalCount === 1 ? "conta ativa" : "contas ativas"} na sua carteira
            </>
          )}
        </p>
      </div>

      <div className="filters-bar flex flex-wrap items-center gap-2">
        <button
          onClick={() => {
            setError(null);
            setConflict(null);
            setNameError(null);
            setJobTitleError(null);
            setOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" strokeWidth={2.5} />
          Novo contato
        </button>
        <button onClick={() => setImportOpen(true)} className="btn-secondary">
          <Upload className="h-4 w-4" strokeWidth={2} />
          Importar
        </button>
        {/* Mesmo padrão do Pipeline (ver pipeline-view.tsx) — botão só-ícone
            ao lado de "Importar", abre o histórico com desfazer/baixar
            erros. Pedido explícito: "histórico de importações nos clientes
            também, mesma coisa dos negócios". */}
        <button onClick={() => setImportHistoryOpen(true)} className="icon-btn" title="Histórico de importações">
          <History className="h-4 w-4" strokeWidth={2} />
        </button>
        {isOwner && (
          <a
            href={`/api/contacts/export?${buildFilterParams().toString()}`}
            onClick={() => trackUse("clientes.exportar")}
            className="btn-secondary"
            title="Exporta só os contatos que batem com a busca e os filtros atuais"
          >
            <Download className="h-4 w-4" strokeWidth={2} />
            Exportar
          </a>
        )}
      </div>

      <div className="filters-bar flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400 dark:text-neutral-500"
            strokeWidth={2}
          />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Buscar por nome, e-mail ou celular"
            className="field-input w-full py-1.5 pl-8 text-sm"
          />
        </div>
        {canFilterByConsultant && (
          <Select
            value={responsavelFilter}
            onChange={(value) => {
              setResponsavelFilter(value);
              setPage(1);
            }}
            className="w-full py-1.5 text-sm sm:w-52"
            ariaLabel="Filtrar por consultor"
            options={[
              { value: "", label: "Todos os consultores" },
              { value: NO_RESPONSAVEL, label: "Sem consultor" },
              ...orderedMembers.map((member) => ({
                value: member.id,
                label: member.id === currentUserId ? "Eu" : member.name,
              })),
            ]}
          />
        )}
        <FilterPopover active={hasFilters} onClear={clearFilters} onOpen={loadAvailableTags}>
          {sourceOptions.length > 0 && (
            <div className="space-y-1">
              <label className="field-label">Origem</label>
              <Select
                value={sourceFilter}
                onChange={(v) => {
                  setSourceFilter(v);
                  setPage(1);
                }}
                className="w-full py-1.5 text-sm"
                options={[
                  { value: "", label: "Todas as origens" },
                  ...sourceOptions.map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>
          )}
          <div className="space-y-1">
            <label className="field-label">Cargo</label>
            <Select
              value={jobTitleFilter}
              onChange={(v) => {
                setJobTitleFilter(v);
                setPage(1);
              }}
              className="w-full py-1.5 text-sm"
              options={[
                { value: "", label: "Todos os cargos" },
                { value: NO_JOB_TITLE, label: "Sem cargo cadastrado" },
                ...jobTitleOptions.map((j) => ({ value: j, label: j })),
              ]}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Tag</label>
            {tagsLoading ? (
              <div className="flex h-9 items-center gap-2 text-xs text-neutral-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Carregando tags...
              </div>
            ) : (
              <Select
                value={tagFilter}
                onChange={(v) => {
                  setTagFilter(v);
                  setPage(1);
                }}
                className="w-full py-1.5 text-sm"
                options={[
                  { value: "", label: "Todas as tags" },
                  ...tagOptions.map((t) => ({ value: t, label: t })),
                ]}
              />
            )}
          </div>
          <div className="space-y-1">
            <label className="field-label">Consultor</label>
            <Select
              value={responsavelFilter}
              onChange={(v) => {
                setResponsavelFilter(v);
                setPage(1);
              }}
              className="w-full py-1.5 text-sm"
              options={[
                { value: "", label: "Todos os consultores" },
                { value: NO_RESPONSAVEL, label: "Sem consultor" },
                ...orderedMembers.map((m) => ({ value: m.id, label: m.id === currentUserId ? "Eu" : m.name })),
              ]}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Estado</label>
            <Select
              value={stateFilter}
              onChange={(v) => {
                setStateFilter(v);
                setPage(1);
              }}
              className="w-full py-1.5 text-sm"
              options={[{ value: "", label: "Todos os estados" }, ...ESTADOS_BR]}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Cidade</label>
            <input
              value={cityFilter}
              onChange={(e) => {
                setCityFilter(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por cidade"
              className="field-input w-full py-1.5 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Grupo</label>
            <input
              value={groupNumberFilter}
              onChange={(event) => {
                setGroupNumberFilter(event.target.value.replace(/\D/g, ""));
                setPage(1);
              }}
              inputMode="numeric"
              placeholder="Número exato do grupo"
              className="field-input w-full py-1.5 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Valor do negócio</label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                <span>Mínimo</span>
                <CurrencyInput
                  value={dealValueMin}
                  onChange={(value) => {
                    setDealValueMin(value);
                    setPage(1);
                  }}
                  className="py-1.5 text-sm"
                />
              </label>
              <label className="space-y-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                <span>Máximo</span>
                <CurrencyInput
                  value={dealValueMax}
                  onChange={(value) => {
                    setDealValueMax(value);
                    setPage(1);
                  }}
                  className="py-1.5 text-sm"
                />
              </label>
            </div>
          </div>
          <button
            onClick={() => {
              setOnlyWithDeals((v) => !v);
              setPage(1);
            }}
            className={`w-full rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              onlyWithDeals
                ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                : "border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            }`}
          >
            Só com negócios
          </button>
          <button
            onClick={() => {
              setOnlyWonDeals((v) => !v);
              setPage(1);
            }}
            className={`w-full rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              onlyWonDeals
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            }`}
          >
            Apenas com negócios ganhos
          </button>
          {/* Mesmo estado dos ColumnFilter no cabeçalho da tabela (ver
              abaixo) — repetido aqui pra quem prefere o painel geral, e pra
              continuar disponível na visão mobile (cards, sem tabela). */}
          <div className="space-y-1">
            <label className="field-label">E-mail</label>
            <PresenceToggle value={hasEmailFilter} onChange={(v) => { setHasEmailFilter(v); setPage(1); }} />
          </div>
          <div className="space-y-1">
            <label className="field-label">WhatsApp</label>
            <PresenceToggle value={hasWhatsappFilter} onChange={(v) => { setHasWhatsappFilter(v); setPage(1); }} />
          </div>
          <div className="space-y-1.5 border-t border-neutral-100 pt-2.5 dark:border-neutral-800">
            <label className="field-label">Cadastrado em</label>
            <DateRangeField
              from={registeredFrom}
              to={registeredTo}
              className="w-full py-1.5 text-sm"
              quickRanges={QUICK_RANGES}
              onSelect={(r) => {
                setRegisteredFrom(r.from);
                setRegisteredTo(r.to);
                setPage(1);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <label className="field-label">Última atualização</label>
            <DateRangeField
              from={updatedFrom}
              to={updatedTo}
              className="w-full py-1.5 text-sm"
              quickRanges={QUICK_RANGES}
              onSelect={(r) => {
                setUpdatedFrom(r.from);
                setUpdatedTo(r.to);
                setPage(1);
              }}
            />
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
              Qualquer alteração no contato — inclusive a que a importação de planilha faz num contato que já existia.
            </p>
          </div>
        </FilterPopover>
        {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-neutral-400 dark:text-neutral-500" strokeWidth={2.5} />}
        {selectedIds.size > 0 && (
          <div className="ml-auto">
            <SelectionBar count={selectedIds.size} onClear={clearSelection}>
              <BulkActionPopover icon={Tags} label="Etiquetar">
                {(close) => <TagPopoverBody busy={bulkBusy} onApply={async (v) => { await applyBulkTag(v); close(); }} />}
              </BulkActionPopover>
              <BulkActionPopover icon={IdCard} label="Cargo">
                {(close) => (
                  <SelectPopoverBody
                    busy={bulkBusy}
                    options={jobTitleOptions.map((j) => ({ value: j, label: j }))}
                    onApply={async (v) => { await applyBulkField("jobTitle", v); close(); }}
                  />
                )}
              </BulkActionPopover>
              <BulkActionPopover icon={Tag} label="Origem">
                {(close) => (
                  <SelectPopoverBody
                    busy={bulkBusy}
                    options={sources.map((s) => ({ value: s.label, label: s.label }))}
                    onApply={async (v) => { await applyBulkField("source", v); close(); }}
                  />
                )}
              </BulkActionPopover>
              <BulkActionPopover icon={User} label="Responsável">
                {(close) => (
                  <SelectPopoverBody
                    busy={bulkBusy}
                    allowEmpty
                    options={[{ value: "", label: "Ninguém" }, ...members.map((m) => ({ value: m.id, label: m.name }))]}
                    onApply={async (v) => { await applyBulkField("responsavelId", v); close(); }}
                  />
                )}
              </BulkActionPopover>
              {pipelines.length > 0 && (
                <BulkActionPopover icon={Plus} label="Criar negócio">
                  {(close) => (
                    <SelectPopoverBody
                      busy={bulkBusy}
                      initialValue={(pipelines.find((p) => p.isDefault) ?? pipelines[0]).id}
                      applyLabel="Criar"
                      options={pipelines.map((p) => ({ value: p.id, label: p.name }))}
                      onApply={async (v) => { await applyCreateDeals(v); close(); }}
                    />
                  )}
                </BulkActionPopover>
              )}
              <button
                type="button"
                onClick={() => setSendLeadsOpen(true)}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
              >
                <Send className="h-3.5 w-3.5" strokeWidth={2} />
                Enviar leads e criar negócios
              </button>
              {isManager && (
                <button
                  type="button"
                  onClick={startBulkDelete}
                  disabled={bulkBusy}
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                  Apagar
                </button>
              )}
            </SelectionBar>
          </div>
        )}
      </div>
      {bulkError && <p className="shrink-0 text-sm text-red-600 dark:text-red-400">{bulkError}</p>}
      {bulkNotice && <p className="shrink-0 text-sm text-neutral-500 dark:text-neutral-400">{bulkNotice}</p>}

      {/* Só este bloco rola; cabeçalho e paginação ficam sempre à vista. A
          navegação mobile já ocupa espaço próprio no shell. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-4 lg:pb-3">
      {!filtersReady ? (
        // Ainda esperando a 1ª busca pós-restauração do localStorage (ver
        // filtersReady acima) — evita piscar `initialContacts` (sem o filtro
        // salvo) antes de trocar pra lista filtrada de verdade.
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-neutral-300 dark:text-neutral-700" strokeWidth={2} />
        </div>
      ) : totalCount === 0 ? (
        <div className="card">
          <EmptyState
            icon={Inbox}
            title="Nenhum contato cadastrado"
            description="Cadastre clientes para vincular a negócios e tarefas."
          />
        </div>
      ) : contacts.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={SearchX}
            title="Nenhum contato encontrado"
            description="Ajuste a busca ou limpe os filtros."
          />
        </div>
      ) : (
        <>
          {desktop === null && (
            <div className="card min-h-64 animate-pulse bg-neutral-100 dark:bg-neutral-900" />
          )}
          {/* Mobile: cards */}
          {desktop === false && (
          <div className="space-y-2">
            {contacts.map((c) => (
              <div key={c.id} className="group card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.id)}
                      onClick={(e) => toggleSelect(c.id, e.shiftKey)}
                      onChange={() => {}}
                      className={`accent-neutral-900 dark:accent-white ${
                        selectedIds.has(c.id) ? "" : "opacity-0 group-hover:opacity-100 coarse:opacity-100"
                      }`}
                    />
                    <Link
                      href={`/clientes/${c.id}`}
                      className="flex min-w-0 items-center gap-2 font-medium text-neutral-900 dark:text-neutral-100 hover:underline"
                    >
                      <Avatar name={c.name} size="xs" />
                      <span className="truncate">{c.name}</span>
                    </Link>
                  </div>
                  <EditContactDialog contact={c} sources={sources} jobTitles={jobTitles} members={members} customFields={customFields} />
                </div>
                <div className="mt-2 space-y-1 text-sm text-neutral-500 dark:text-neutral-400">
                  <p className="flex items-center gap-1.5 truncate">
                    <Mail className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={2} />
                    {c.email ?? "—"}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={2} />
                    {c.whatsapp ?? c.phone ?? "—"}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <IdCard className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={2} />
                    {c.jobTitle ?? "—"}
                  </p>
                  {c.company && (
                    <p className="flex items-center gap-1.5 truncate">
                      <Building2 className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={2} />
                      {c.company}
                    </p>
                  )}
                </div>
                {c.latestDeal && (
                  <div className="mt-2 grid grid-cols-2 gap-3 border-t border-neutral-100 pt-2 dark:border-neutral-800">
                    <div className="min-w-0">
                      <p className="text-[11px] text-neutral-400 dark:text-neutral-500">Valor</p>
                      <p className="truncate text-sm font-semibold tabular-nums text-neutral-800 dark:text-neutral-200">
                        {c.latestDeal.value != null ? formatCurrency(c.latestDeal.value) : "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-neutral-400 dark:text-neutral-500">Grupo e cota</p>
                      <p className="truncate text-sm font-medium text-neutral-700 dark:text-neutral-300">
                        {c.latestDeal.groupNumber
                          ? `${c.latestDeal.groupNumber}${c.latestDeal.quotaNumber ? ` · ${c.latestDeal.quotaNumber}${c.latestDeal.quotaDigit ? `-${c.latestDeal.quotaDigit}` : ""}` : ""}`
                          : "—"}
                      </p>
                    </div>
                    {c.latestDeal.status === "WON" && (
                      <button
                        type="button"
                        onClick={() => setDocsDeal({ dealId: c.latestDeal!.id, client: c.name })}
                        className="col-span-2 flex items-center justify-center gap-1.5 rounded-md border border-brand/30 bg-brand-light/50 px-3 py-1.5 text-sm font-medium text-brand dark:bg-[var(--brand-subtle)]"
                      >
                        <Paperclip className="h-4 w-4" strokeWidth={2} /> Enviar documentos ao administrativo
                      </button>
                    )}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  {c.source ? (
                    <Badge tone={SOURCE_TONE[c.source] ?? "neutral"} dot>
                      {c.source}
                    </Badge>
                  ) : (
                    <span className="text-xs text-neutral-400 dark:text-neutral-500">Origem não informada</span>
                  )}
                  <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                    <Briefcase className="h-3.5 w-3.5 opacity-50" strokeWidth={2} />
                    {c._count.deals} {c._count.deals === 1 ? "negócio" : "negócios"}
                  </span>
                </div>
                {c.responsavel && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                    <Avatar name={c.responsavel.name} size="xs" />
                    {c.responsavel.name}
                  </div>
                )}
              </div>
            ))}
          </div>
          )}

          {/* Desktop: table */}
          {/* overflow-y-hidden explícito — sem isso o eixo Y deste wrapper
              também vira "auto" (mistura de overflow-x/y não-visible vira os
              DOIS "auto", regra do CSS), e ele vira um SEGUNDO container que
              rola sozinho por dentro do de fora, brigando com o <thead>
              sticky abaixo (que gruda nesse ancestral errado, que nunca rola
              de verdade, em vez de no wrapper externo que rola a lista
              inteira). Mesma armadilha já documentada em deals-list.tsx. */}
          {desktop === true && (
          <div className="card overflow-x-auto overflow-y-hidden border border-neutral-200 dark:border-neutral-800/80 shadow-sm">
            <table className="w-full text-sm">
              {/* sticky top-0: "Selecionar todos" continua à vista rolando a
                  lista inteira — antes só aparecia no topo da tabela, e
                  reaparecer pra selecionar de novo exigia rolar até lá. bg-
                  opaco (não a superfície translúcida de .card, que deixaria
                  as linhas "vazando" por trás) cobre de verdade o que passa
                  por baixo ao rolar. */}
              <thead className="sticky top-0 z-10 bg-white dark:bg-neutral-900">
                <tr className="border-b border-neutral-200 bg-neutral-100/90 dark:border-neutral-800 dark:bg-neutral-900/90 text-left text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider whitespace-nowrap">
                  <th className="border-r border-neutral-200 dark:border-neutral-800/60 px-3 py-3 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      className="accent-brand"
                      aria-label="Selecionar todos"
                    />
                  </th>
                  <th className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5 text-brand" strokeWidth={2} />
                      Nome
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" strokeWidth={2} />
                        WhatsApp
                      </span>
                      <ColumnFilter
                        value={hasWhatsappFilter}
                        onChange={(v) => { setHasWhatsappFilter(v as "" | "yes" | "no"); setPage(1); }}
                        options={[{ value: "yes", label: "Com WhatsApp" }, { value: "no", label: "Sem WhatsApp" }]}
                      />
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 px-4 py-3 whitespace-nowrap dark:border-neutral-800/60">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                        E-mail
                      </span>
                      <ColumnFilter
                        value={hasEmailFilter}
                        onChange={(value) => { setHasEmailFilter(value as "" | "yes" | "no"); setPage(1); }}
                        options={[{ value: "yes", label: "Com e-mail" }, { value: "no", label: "Sem e-mail" }]}
                      />
                    </span>
                  </th>
                  <th className="border-r border-neutral-200 px-4 py-3 whitespace-nowrap dark:border-neutral-800/60">
                    <span className="inline-flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                      Empresa
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <IdCard className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                        Cargo
                      </span>
                      <ColumnFilter
                        value={jobTitleFilter}
                        onChange={(v) => { setJobTitleFilter(v); setPage(1); }}
                        allLabel="Todos os cargos"
                        options={[
                          { value: NO_JOB_TITLE, label: "Sem cargo cadastrado" },
                          ...jobTitleOptions.map((j) => ({ value: j, label: j })),
                        ]}
                      />
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Tag className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                        Origem
                      </span>
                      {sourceOptions.length > 0 && (
                        <ColumnFilter
                          value={sourceFilter}
                          onChange={(v) => { setSourceFilter(v); setPage(1); }}
                          allLabel="Todas as origens"
                          options={sourceOptions.map((s) => ({ value: s, label: s }))}
                        />
                      )}
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                        Consultor
                      </span>
                      <ColumnFilter
                        value={responsavelFilter}
                        onChange={(v) => { setResponsavelFilter(v); setPage(1); }}
                        allLabel="Todos os consultores"
                        options={[
                          { value: NO_RESPONSAVEL, label: "Sem consultor" },
                          ...orderedMembers.map((m) => ({ value: m.id, label: m.id === currentUserId ? "Eu" : m.name })),
                        ]}
                      />
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Briefcase className="h-3.5 w-3.5 text-brand" strokeWidth={2} />
                        Negócios
                      </span>
                      <ColumnFilter
                        value={onlyWonDeals ? "won" : onlyWithDeals ? "1" : ""}
                        onChange={(v) => { setOnlyWithDeals(v === "1"); setOnlyWonDeals(v === "won"); setPage(1); }}
                        allLabel="Todos"
                        options={[{ value: "1", label: "Só com negócios" }, { value: "won", label: "Apenas com negócios ganhos" }]}
                      />
                    </span>
                  </th>
                  <th className="border-r border-neutral-200 px-4 py-3 whitespace-nowrap dark:border-neutral-800/60">
                    <span className="inline-flex items-center gap-1.5">
                      <BadgeDollarSign className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" strokeWidth={2} />
                      Valor
                    </span>
                  </th>
                  <th className="border-r border-neutral-200 px-4 py-3 whitespace-nowrap dark:border-neutral-800/60">
                    <span className="inline-flex items-center gap-1.5">
                      <Hash className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                      Grupo / cota
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Tags className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                        Tag
                      </span>
                      <ColumnFilter
                        value={tagFilter}
                        onChange={(v) => { setTagFilter(v); setPage(1); }}
                        allLabel={tagsLoading ? "Carregando tags..." : "Todas as tags"}
                        options={tagOptions.map((t) => ({ value: t, label: t }))}
                        onOpen={loadAvailableTags}
                      />
                    </span>
                  </th>
                  <th className="group/th border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex w-full items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Inbox className="h-3.5 w-3.5 opacity-60 shrink-0" strokeWidth={2} />
                        <span className="truncate">Cadastrado</span>
                      </span>
                      <button
                        onClick={() => setDateFilterOpen(true)}
                        className={`icon-btn relative h-7 w-7 border transition-colors ${
                          registeredFrom || registeredTo
                            ? "border-brand text-brand bg-brand/10"
                            : "border-neutral-300 dark:border-neutral-700 hover:border-neutral-400 dark:hover:border-neutral-600"
                        }`}
                        aria-label="Filtrar por data"
                      >
                        <Filter className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </span>
                  </th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800/60">
                {contacts.map((c) => (
                  <tr key={c.id} className="group transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900/80">
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-3 py-3 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(c.id)}
                        onClick={(e) => toggleSelect(c.id, e.shiftKey)}
                        onChange={() => {}}
                        className={`accent-brand ${
                          selectedIds.has(c.id) ? "" : "opacity-0 group-hover:opacity-100 coarse:opacity-100"
                        }`}
                      />
                    </td>
                    <td className="max-w-80 border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3">
                      <Link
                        href={`/clientes/${c.id}`}
                        className="flex max-w-72 items-center gap-2.5 font-semibold text-neutral-900 dark:text-neutral-100 hover:text-brand transition-colors"
                        title={c.name}
                      >
                        <Avatar name={c.name} size="xs" className="ring-1 ring-neutral-200 dark:ring-neutral-700 shrink-0" />
                        <span className="min-w-0 truncate">{c.name}</span>
                      </Link>
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 font-mono text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {c.whatsapp || c.phone ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 shrink-0" />
                          {c.whatsapp ?? c.phone}
                        </span>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600">—</span>
                      )}
                    </td>
                    <td className="max-w-64 border-r border-neutral-200 px-4 py-3 text-neutral-700 dark:border-neutral-800/60 dark:text-neutral-300">
                      <span className="block truncate" title={c.email ?? undefined}>{c.email ?? "—"}</span>
                    </td>
                    <td className="max-w-56 border-r border-neutral-200 px-4 py-3 text-neutral-700 dark:border-neutral-800/60 dark:text-neutral-300">
                      <span className="block truncate" title={c.company ?? undefined}>{c.company ?? "—"}</span>
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {c.jobTitle ?? <span className="text-neutral-400 dark:text-neutral-600">—</span>}
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                      {c.source ? (
                        <Badge tone={SOURCE_TONE[c.source] ?? "neutral"} dot>
                          {c.source}
                        </Badge>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600">—</span>
                      )}
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {c.responsavel ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <Avatar name={c.responsavel.name} size="2xs" className="shrink-0" />
                          <span className="whitespace-nowrap">{c.responsavel.name}</span>
                        </span>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600 italic whitespace-nowrap">Sem consultor</span>
                      )}
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                      {c._count.deals > 0 ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 whitespace-nowrap">
                          <Briefcase className="h-3 w-3 shrink-0" strokeWidth={2} />
                          {c._count.deals} {c._count.deals === 1 ? "negócio" : "negócios"}
                        </span>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600 font-mono text-xs">0</span>
                      )}
                      {c.latestDeal?.status === "WON" && (
                        <button
                          type="button"
                          onClick={() => setDocsDeal({ dealId: c.latestDeal!.id, client: c.name })}
                          className="mt-1.5 flex items-center gap-1 text-xs font-medium text-brand transition-colors hover:underline"
                        >
                          <Paperclip className="h-3 w-3" strokeWidth={2} /> Enviar documentos
                        </button>
                      )}
                    </td>
                    <td className="border-r border-neutral-200 px-4 py-3 font-semibold tabular-nums whitespace-nowrap text-neutral-800 dark:border-neutral-800/60 dark:text-neutral-200">
                      {c.latestDeal?.value != null ? formatCurrency(c.latestDeal.value) : "—"}
                    </td>
                    <td className="border-r border-neutral-200 px-4 py-3 whitespace-nowrap dark:border-neutral-800/60">
                      {c.latestDeal?.groupNumber ? (
                        <div>
                          <p className="font-medium text-neutral-800 dark:text-neutral-200">Grupo {c.latestDeal.groupNumber}</p>
                          {c.latestDeal.quotaNumber && (
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                              Cota {c.latestDeal.quotaNumber}{c.latestDeal.quotaDigit ? `-${c.latestDeal.quotaDigit}` : ""}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600">—</span>
                      )}
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 whitespace-nowrap">
                      {c.tags.length > 0 ? (
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          {c.tags.map((tag) => (
                            <Badge key={tag} tone="neutral" dot>
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-neutral-400 dark:text-neutral-600">—</span>
                      )}
                    </td>
                    <td className="border-r border-neutral-200 dark:border-neutral-800/60 px-4 py-3 text-xs font-mono text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                      {new Date(c.createdAt).toLocaleDateString("pt-BR")}
                      {/* Segunda linha só quando o contato MUDOU depois de
                          entrar — é o que responde "o que a importação
                          acabou de atualizar?" sem precisar de uma coluna
                          nova (a tabela já é larga). Contato nunca editado
                          tem updatedAt == createdAt e não mostra nada. */}
                      {new Date(c.updatedAt).toLocaleDateString("pt-BR") !== new Date(c.createdAt).toLocaleDateString("pt-BR") && (
                        <span className="block text-[11px] text-neutral-400 dark:text-neutral-500" title="Última atualização">
                          ed. {new Date(c.updatedAt).toLocaleDateString("pt-BR")}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <EditContactDialog contact={c} sources={sources} jobTitles={jobTitles} members={members} customFields={customFields} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </>
      )}
      </div>

      {/* shrink-0: fora do scroll acima — a paginação (e o "Por página",
          onde alguém pode escolher 1000 pra ver mais) fica sempre visível,
          sem precisar descer a lista inteira pra trocar de página. */}
      <div className="shrink-0">
        <Pagination
          page={page}
          pageSize={pageSize}
          totalCount={totalCount}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          pageSizeOptions={PAGE_SIZE_OPTIONS}
          itemLabel="contas"
        />
      </div>

      {docsDeal && <SendExtraDocumentsDialog dealId={docsDeal.dealId} clientName={docsDeal.client} onClose={() => setDocsDeal(null)} />}

      {confirmBulkDelete && (
        <ConfirmDialog
          title={`Apagar ${selectedIds.size} contato${selectedIds.size === 1 ? "" : "s"}?`}
          description="Essa ação não pode ser desfeita."
          confirmLabel="Apagar"
          onClose={() => setConfirmBulkDelete(false)}
          onConfirm={async () => {
            await bulkDelete();
            setConfirmBulkDelete(false);
          }}
        />
      )}

      {dealsBlock && (
        <DealsBlockDialog
          contacts={dealsBlock}
          selectedCount={selectedContactIds.length}
          isOwner={isOwner}
          onClose={() => setDealsBlock(null)}
          onConfirm={async () => {
            await bulkDelete(true);
            setDealsBlock(null);
          }}
        />
      )}

      {dateFilterOpen && (
        <Modal onClose={() => setDateFilterOpen(false)} maxWidth="max-w-2xl">
          <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">Filtrar por data de cadastro</h2>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="field-label mb-2 block">De</label>
                <input
                  type="date"
                  value={registeredFrom}
                  onChange={(e) => setRegisteredFrom(e.target.value)}
                  className="field-input w-full"
                />
              </div>
              <div>
                <label className="field-label mb-2 block">Até</label>
                <input
                  type="date"
                  value={registeredTo}
                  onChange={(e) => setRegisteredTo(e.target.value)}
                  className="field-input w-full"
                />
              </div>
            </div>
            <div className="rounded-lg bg-neutral-50 p-4 dark:bg-neutral-800/50">
              <DateRangeField
                from={registeredFrom}
                to={registeredTo}
                onSelect={(r) => { setRegisteredFrom(r.from); setRegisteredTo(r.to); }}
                quickRanges={QUICK_RANGES}
                className="w-full"
              />
            </div>
            <div className="flex gap-2 pt-4">
              <button
                type="button"
                onClick={() => { setRegisteredFrom(""); setRegisteredTo(""); setPage(1); setDateFilterOpen(false); }}
                className="btn-ghost flex-1"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={() => { setPage(1); setDateFilterOpen(false); }}
                className="btn-primary flex-1"
              >
                Aplicar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {sendLeadsOpen && (
        <SendLeadsDialog
          contactIds={selectedContactIds}
          contactsWithDealHistory={selectedContactsWithDealHistory}
          onClose={() => setSendLeadsOpen(false)}
          onSent={() => {
            trackUse("clientes.massa.mensagem");
            clearSelection();
            router.refresh();
          }}
          onCreateScript={() => router.push(`/whatsapp/scripts/novo?returnTo=${encodeURIComponent("/clientes")}`)}
        />
      )}

      {open && (
        <Modal onClose={() => setOpen(false)} maxWidth="max-w-xl">
          <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">Novo contato</h2>
          <form onSubmit={handleSubmit} className="space-y-3">
            <Field
              id="new-contact-name"
              label="Nome *"
              value={name}
              onChange={(v) => {
                setName(v);
                setNameError(null);
              }}
              error={nameError}
              autoFocus
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="E-mail" value={email} onChange={setEmail} type="email" />
              <Field label="Empresa" value={company} onChange={setCompany} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <PhoneInput
                label="Celular"
                value={phone}
                onChange={(v) => { setPhone(v); setPhoneError(null); }}
                error={phoneError}
              />
              <PhoneInput
                label="WhatsApp"
                value={whatsapp}
                onChange={(v) => { setWhatsapp(v); setWhatsappError(null); }}
                error={whatsappError}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="field-label">Cargo *</label>
                <Select
                  id="new-contact-job-title"
                  value={jobTitle}
                  onChange={(v) => {
                    setJobTitle(v);
                    setJobTitleError(null);
                  }}
                  invalid={!!jobTitleError}
                  describedBy="new-contact-job-title-error"
                  placeholder="Selecione o cargo"
                  options={jobTitles.map((j) => ({ value: j.label, label: j.label }))}
                />
                {jobTitleError ? (
                  <FieldError id="new-contact-job-title-error">{jobTitleError}</FieldError>
                ) : (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">Essencial pra achar o lead certo depois.</p>
                )}
              </div>
              <div className="space-y-1">
                <label className="field-label">Responsável</label>
                <Select
                  value={responsavelId}
                  onChange={setResponsavelId}
                  options={[{ value: "", label: "Ninguém" }, ...members.map((m) => ({ value: m.id, label: m.name }))]}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BirthDateInput
                value={birthDate}
                onChange={(v) => { setBirthDate(v); setBirthDateError(null); }}
                error={birthDateError}
              />
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="field-label">CEP</label>
                  {cepAutofill.loading && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.5} />
                      Buscando
                    </span>
                  )}
                </div>
                <input value={zipCode} onChange={(e) => setZipCode(e.target.value)} className="field-input" />
                {cepAutofill.error && <p className="text-xs text-amber-600 dark:text-amber-400">{cepAutofill.error}</p>}
              </div>
            </div>
            <Field label="Cidade" value={city} onChange={setCity} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Endereço" value={address} onChange={setAddress} />
              <div className="space-y-1">
                <label className="field-label">Estado</label>
                <Select value={state} onChange={setState} placeholder="Selecione o estado" options={[{ value: "", label: "—" }, ...ESTADOS_BR]} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Número" value={addressNumber} onChange={setAddressNumber} />
              <Field label="Complemento" value={addressComplement} onChange={setAddressComplement} />
              <Field label="Bairro" value={neighborhood} onChange={setNeighborhood} />
            </div>
            <Field label="Tags (separadas por vírgula)" value={tags} onChange={setTags} />
            <div className="space-y-1">
              <label className="field-label">Origem</label>
              <Select
                value={source}
                onChange={setSource}
                options={[{ value: "", label: "—" }, ...sources.map((s) => ({ value: s.label, label: s.label }))]}
              />
            </div>
            <CustomFieldsFieldset definitions={customFields} values={customFieldValues} onChange={setCustomFieldValues} />

            <div ref={feedbackRef} className="space-y-3">
              {conflict && (
                <ContactConflictNotice
                  conflict={conflict}
                  onClaim={conflict.claimable ? handleClaim : undefined}
                  claiming={claiming}
                  onUpdateExisting={handleClaim}
                  updatingExisting={claiming}
                />
              )}
              {error && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="btn-ghost">
                Cancelar
              </button>
              <button type="submit" disabled={creating} className="btn-primary">
                {creating && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />}
                {creating ? (
                  <span className="inline-flex items-center gap-1">
                    Criando
                    <LoadingDots />
                  </span>
                ) : (
                  "Criar"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {importOpen && (
        <ContactImportDialog
          members={members}
          jobTitles={jobTitles}
          sources={sources}
          currentUserId={currentUserId}
          onClose={() => setImportOpen(false)}
          onImported={() => router.refresh()}
        />
      )}

      {importHistoryOpen && <ImportHistoryDialog kind="contacts" onClose={() => setImportHistoryOpen(false)} />}
    </div>
  );
}

/** Segmentado de 3 opções (Todos/Com/Sem) pra filtro de campo preenchido ou
 * não — usado no painel de Filtros geral (o cabeçalho da tabela usa
 * ColumnFilter, mesmo estado). */
function PresenceToggle({ value, onChange }: { value: "" | "yes" | "no"; onChange: (v: "" | "yes" | "no") => void }) {
  const options: { value: "" | "yes" | "no"; label: string }[] = [
    { value: "", label: "Todos" },
    { value: "yes", label: "Com" },
    { value: "no", label: "Sem" },
  ];
  return (
    <div className="flex rounded-md border border-neutral-300 p-0.5 dark:border-neutral-700">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
            value === o.value
              ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
              : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Corpo do popover de "Etiquetar" em massa — texto livre + aplicar (adiciona a tag, não substitui as existentes). */
function TagPopoverBody({ busy, onApply }: { busy: boolean; onApply: (value: string) => Promise<void> }) {
  const [value, setValue] = useState("");
  return (
    <div className="space-y-2">
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Nome da tag"
        className="field-input w-full py-1.5 text-sm"
      />
      <button
        type="button"
        disabled={busy || !value.trim()}
        onClick={() => onApply(value)}
        className="btn-primary w-full py-1.5 text-xs"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} /> : "Aplicar"}
      </button>
    </div>
  );
}

type ContactsWithDeals = {
  id: string;
  name: string;
  deals: {
    id: string;
    name: string;
    status: "OPEN" | "WON" | "LOST";
    stageName: string;
    pipelineName: string;
    ownerName: string;
    hasKeptProposals: boolean;
  }[];
};

const DEAL_STATUS_LABEL = { OPEN: "Em andamento", WON: "Ganho", LOST: "Perdido" } as const;

/**
 * Aviso de "esses contatos têm negócio" antes de apagar em massa — lista
 * cada contato com seus negócios, etapa e responsável, e oferece "Apagar
 * mesmo assim" (apaga os negócios junto, sem Ctrl+Z). Negócio com proposta
 * gerada/enviada só o Dono apaga (mesma regra de DELETE /api/deals/[id]):
 * para os demais o botão fica desligado em vez de falhar depois.
 */
function DealsBlockDialog({
  contacts,
  selectedCount,
  isOwner,
  onConfirm,
  onClose,
}: {
  contacts: ContactsWithDeals[];
  selectedCount: number;
  isOwner: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const dealCount = contacts.reduce((sum, c) => sum + c.deals.length, 0);
  const openCount = contacts.reduce((sum, c) => sum + c.deals.filter((d) => d.status === "OPEN").length, 0);
  const blockedByProposals = !isOwner && contacts.some((c) => c.deals.some((d) => d.hasKeptProposals));
  const withoutDeals = selectedCount - contacts.length;

  return (
    <Modal onClose={onClose} maxWidth="max-w-xl">
      <div className="flex gap-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 dark:bg-red-500/15">
          <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" strokeWidth={2} />
        </div>
        <div className="mt-0.5 min-w-0 flex-1">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            {contacts.length === 1 ? "Este contato tem" : `${contacts.length} contatos têm`} negócio vinculado
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
            {openCount > 0 ? `${openCount} negócio${openCount === 1 ? " está" : "s estão"} em andamento. ` : ""}
            Apagar mesmo assim remove {dealCount === 1 ? "o negócio" : `os ${dealCount} negócios`} abaixo junto com{" "}
            {contacts.length === 1 ? "o contato" : "os contatos"}
            {withoutDeals > 0 ? `, além de ${withoutDeals} contato${withoutDeals === 1 ? "" : "s"} sem negócio` : ""}. Não dá para desfazer.
          </p>
        </div>
      </div>

      <ul className="mt-4 max-h-[40dvh] divide-y divide-neutral-100 overflow-y-auto border-y border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        {contacts.map((c) => (
          <li key={c.id} className="py-2.5">
            <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{c.name}</p>
            <ul className="mt-1 space-y-0.5">
              {c.deals.map((d) => (
                <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-600 dark:text-neutral-400">
                  <span className="text-neutral-800 dark:text-neutral-200">{d.name}</span>
                  <span>
                    {DEAL_STATUS_LABEL[d.status]} · {d.pipelineName} › {d.stageName}
                  </span>
                  <span>Responsável: {d.ownerName}</span>
                  {d.hasKeptProposals && <span className="text-amber-700 dark:text-amber-400">tem proposta enviada</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>

      {blockedByProposals && (
        <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
          Há negócios com proposta gerada ou enviada — ficam no histórico comercial e só o Dono pode apagá-los. Tire esses contatos da seleção ou peça ao Dono.
        </p>
      )}

      <div className="mt-5 flex justify-end gap-3">
        <button type="button" onClick={onClose} className="btn-secondary">
          Cancelar
        </button>
        <button
          type="button"
          disabled={loading || blockedByProposals}
          onClick={async () => {
            setLoading(true);
            await onConfirm();
            setLoading(false);
          }}
          className="btn-danger"
        >
          {loading ? "Apagando…" : "Apagar mesmo assim"}
        </button>
      </div>
    </Modal>
  );
}
