import { createBrowserRouter, replace, type RouteObject } from "react-router";
import { RoutePlaceholder, Shell } from "./App";
import { JobsPending, JobsRoute } from "./features/jobs/JobsPage";
import {
  InspectionPending,
  OverviewRoute,
  VersionsRoute,
} from "./features/inspection/InspectionPage";
import { RegistrationPage } from "./features/registration/RegistrationPage";
import {
  jobsLoader,
  overviewLoader,
  shouldRevalidateMetadata,
  versionLoader,
} from "./loaders";
import { jobsUrl } from "./urls";

function EmptyFallback() {
  return null;
}

function redirectLoader() {
  return replace(jobsUrl());
}

export const routes: RouteObject[] = [
  {
    id: "shell",
    element: <Shell />,
    children: [
      {
        id: "redirect-root",
        index: true,
        loader: redirectLoader,
        HydrateFallback: EmptyFallback,
        Component: EmptyFallback,
      },
      {
        id: "redirect-ui",
        path: "ui",
        loader: redirectLoader,
        HydrateFallback: EmptyFallback,
        Component: EmptyFallback,
      },
      {
        id: "register",
        path: "ui/register",
        Component: RegistrationPage,
      },
      {
        id: "jobs",
        path: "ui/jobs",
        loader: jobsLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: JobsPending,
        Component: JobsRoute,
      },
      {
        id: "overview",
        path: "ui/jobs/:id",
        loader: overviewLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: InspectionPending,
        Component: OverviewRoute,
      },
      {
        id: "version",
        path: "ui/jobs/:id/versions/:version",
        loader: versionLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: InspectionPending,
        Component: VersionsRoute,
      },
      {
        id: "not-found",
        path: "*",
        Component: RoutePlaceholder,
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
