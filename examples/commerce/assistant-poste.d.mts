export type WorkstationState =
  | "running" | "complete" | "partial" | "failed" | "blocked" | "cancelled" | "reconciliation_required"
  | "denied" | "not_found" | "conflict" | "limited" | "rejected" | "unavailable" | "unknown";

export interface WorkstationReceipt {
  operationId: string;
  state: WorkstationState;
  cancelRequested?: boolean;
  answer?: string;
  verificationStatus?: "unverified";
}

export function createWorkstationClient(options: {
  origin: string;
  key: string;
  model: string;
  fetchImpl?: (url: URL, init: RequestInit) => Promise<Response>;
  trustedProcedures?: ReadonlyMap<string, string>;
}): {
  start(operationId: string, procedureId: string): Promise<WorkstationReceipt>;
  read(operationId: string): Promise<WorkstationReceipt>;
  cancel(operationId: string): Promise<WorkstationReceipt>;
};
