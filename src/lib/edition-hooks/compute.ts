/**
 * Edition hooks for ChainRivals Compute: the Community edition's implementation.
 *
 * `@edition/compute` resolves to `src/ee/edition-hooks/compute.ts` in ChainRivals Cloud builds and to this
 * file in the Community edition (the Cloud file is not part of the public repository). Community
 * code calls these hooks and never imports `@/ee` directly.
 *
 * Here every hook is a no-op: no hosted pool, no workspace policies, no audit trail, no metering.
 * A Community install can still use ChainRivals Cloud features by linking to a Cloud workspace
 * (see docs/CLOUD_LINK.md).
 */
import type { ComputeEdition } from "@/lib/edition-hooks/computeTypes";


export const computeEdition: ComputeEdition = {
  edition: "community",
  hostedPool: null,
  policy: {
    async beforeQueue() {
      return {};
    },
    async agentGate() {
      return { paused: false };
    },
  },
  async audit() {},
  async onFinding() {},
  async recordUsage() {},
};
