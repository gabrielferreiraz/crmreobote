import { LogOut } from "lucide-react";
import { CrmLogo } from "@/components/crm-logo";
import { EquipmentTermModal } from "./equipment-term-modal";
import type { TermDevice } from "@/lib/terms/equipment-term";

// Tela exibida no lugar do dashboard enquanto o termo não foi aceito
// (renderizada no servidor — ver app/(dashboard)/layout.tsx).
export function EquipmentTermGate({
  name,
  dateLabel,
  devices,
  signOutAction,
}: {
  name: string;
  dateLabel: string;
  devices: TermDevice[];
  signOutAction: () => Promise<void>;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-neutral-100 dark:bg-neutral-950">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-5 dark:border-neutral-800 dark:bg-neutral-950 sm:px-8">
        <div className="flex items-center gap-2.5">
          <CrmLogo size={28} className="rounded-md" />
          <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Amplitude</span>
        </div>
        <form action={signOutAction}>
          <button type="submit" className="btn-ghost btn-sm text-neutral-500" aria-label="Sair">
            <LogOut className="h-4 w-4" strokeWidth={2} />
            Sair
          </button>
        </form>
      </header>
      <EquipmentTermModal name={name} dateLabel={dateLabel} devices={devices} />
    </div>
  );
}
