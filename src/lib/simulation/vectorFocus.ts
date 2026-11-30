/**
 * Maps adapter attack-vector ids → hypothesis-engine focus categories.
 * Unknown ids fall through to "generic".
 */
export const VECTOR_FOCUS: Record<string, string> = {
  // EVM
  reentrancy: "reentrancy",
  flashloan: "oracle-manipulation",
  access_control: "access-control",
  governance: "access-control",
  integer_overflow: "arithmetic",
  sandwich: "oracle-manipulation",
  proxy_storage: "upgradeability",
  price_manipulation: "oracle-manipulation",
  // Solana
  missing_signer: "access-control",
  account_confusion: "access-control",
  pda_collision: "cross-contract",
  cpi_privilege: "cross-contract",
  // Stellar / Soroban
  soroban_auth_bypass: "access-control",
  storage_ttl_grief: "supply-integrity",
  trustline_assumption: "cross-contract",
  // Aptos
  capability_leak: "access-control",
  public_entry_gap: "access-control",
  resource_ability: "supply-integrity",
  // Sui
  object_hijack: "access-control",
  shared_race: "cross-contract",
  capability_scope: "access-control",
  // CosmWasm
  cw_missing_admin_check: "access-control",
  cw_reply_state: "reentrancy",
  cw_migrate_unrestricted: "upgradeability",
  cw_ibc_ack_forge: "cross-contract",
  // NEAR
  near_missing_predecessor: "access-control",
  near_callback_gas: "cross-contract",
  near_reentrancy: "reentrancy",
  near_storage_griefing: "supply-integrity",
};

export function focusForVector(vectorId: string): string {
  return VECTOR_FOCUS[vectorId] || "generic";
}

/** EVM vector ids that have a fork harness (or a best-effort probe). */
export const EVM_FORK_VECTOR_IDS = [
  "reentrancy",
  "access_control",
  "flashloan",
  "price_manipulation",
  "integer_overflow",
  "proxy_storage",
  "governance",
  "sandwich",
] as const;

export type EvmForkVectorId = (typeof EVM_FORK_VECTOR_IDS)[number];

export function isEvmForkVector(id: string): id is EvmForkVectorId {
  return (EVM_FORK_VECTOR_IDS as readonly string[]).includes(id);
}
