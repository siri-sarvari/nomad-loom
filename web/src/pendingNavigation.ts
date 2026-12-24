import { useNavigation } from "react-router";
import { readRoute } from "./urls";

export function pendingNavigationStatus(
  location: Pick<Location, "pathname" | "search"> | null | undefined,
  state: string,
) {
  if (state !== "loading" || !location) return null;
  const route = readRoute(location);
  switch (route?.page) {
    case "version":
      return `Loading version v${route.version}…`;
    case "overview":
      return "Loading job overview…";
    case "jobs":
      return "Loading jobs…";
    default:
      return null;
  }
}

export function usePendingNavigationStatus() {
  const navigation = useNavigation();
  return pendingNavigationStatus(navigation.location, navigation.state);
}
