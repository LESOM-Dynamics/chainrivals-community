/** A Vanta Security Task, as Vanta's Build Integrations API takes it (PUT /v1/resources/security_task). */
export interface VantaSecurityTask {
  displayName: string;
  uniqueId: string;
  externalUrl: string;
  taskId: string;
  taskTitle: string;
  createdTimestamp: string;
  taskState: "OPEN" | "IN_PROGRESS" | "CLOSED";
  priority: "P0" | "P1" | "P2" | "P3" | "P4";
  assignees: string[];
  creator: string;
  labels: string[];
  /** Required when taskState is CLOSED; absent otherwise. */
  closedTimestamp?: string;
  updatedTimestamp?: string;
}

export interface ComplianceEdition {
  edition: "community" | "cloud";
  /**
   * Incident follow-ups to send to Vanta as Security Tasks, for one workspace.
   * null = this edition has none to send (the Community edition has no Investigator).
   * Throws when the data could not be read completely: a partial list must never be synced,
   * because Vanta deletes whatever a sync leaves out.
   */
  securityTasks(orgId: string, linkBase: string): Promise<VantaSecurityTask[] | null>;
}
