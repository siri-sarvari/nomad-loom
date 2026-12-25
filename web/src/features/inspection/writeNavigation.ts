import { createContext, useContext } from "react";

export type InspectionWriteKind = "removal" | "label" | "default";

export type InspectionWriteToken = number;

export type InspectionWriteDestination = {
  url: string;
  state?: unknown;
};

export type InspectionWriteNavigation = {
  readonly blocked: boolean;
  readonly pendingKinds: readonly InspectionWriteKind[];
  beginWrite(kind: InspectionWriteKind): InspectionWriteToken;
  finishWrite(
    token: InspectionWriteToken,
    destination?: InspectionWriteDestination,
  ): void;
  navigateAfterWrite(destination: InspectionWriteDestination): void;
};

export const InspectionWriteNavigationContext =
  createContext<InspectionWriteNavigation | null>(null);

export function useInspectionWriteNavigation() {
  const value = useContext(InspectionWriteNavigationContext);
  if (!value)
    throw new Error(
      "Inspection write navigation must be provided by the active route owner.",
    );
  return value;
}
