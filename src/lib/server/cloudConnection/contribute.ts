import { computeEdition } from "@edition/compute";
import type { JobRow } from "@/lib/server/compute/store";
import type { ComputeFinding } from "@/lib/server/compute/types";
import { cloudFetch, getCloudConnection } from "./client";

/**
 * A self-hosted install linked to ChainRivals Cloud offers its findings to the network intel feed.
 * Cloud keeps them only when the linked workspace opted in to contributing (and publishes a signal
 * only once several workspaces report it). Findings of jobs that already ran in Cloud are skipped.
 */
export async function contributeFindingToCloud(job: Pick<JobRow, "id" | "target">, finding: ComputeFinding): Promise<void> {
  if (computeEdition.edition === "cloud" || job.target === "cloud") return;
  if (!finding.address || !finding.chain) return;
  const conn = await getCloudConnection();
  if (!conn) return;
  await cloudFetch(conn, "/signals", {
    body: {
      signals: [
        {
          chain: finding.chain,
          address: finding.address,
          tx: finding.txHash || "",
          type: "compute_watch",
          severity: finding.severity || "medium",
          title: finding.title,
        },
      ],
    },
    timeoutMs: 4_000,
  }).catch(() => undefined);
}
