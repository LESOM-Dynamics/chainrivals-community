/**
 * Edition hooks for compliance sync (Vanta): the Community edition's implementation.
 * `@edition/compliance` resolves to src/ee/edition-hooks/compliance.ts in ChainRivals Cloud builds.
 *
 * Community syncs monitored contracts only; incident cases come from Investigator (Cloud).
 */
import type { ComplianceEdition } from "@/lib/edition-hooks/complianceTypes";

export const complianceEdition: ComplianceEdition = {
  edition: "community",
  async securityTasks() {
    return null;
  },
};
