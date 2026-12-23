import { createBrowserRouter, redirect, type RouteObject } from "react-router";
import { RoutePlaceholder, Shell } from "./App";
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
  return redirect(jobsUrl());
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
        Component: RoutePlaceholder,
      },
      {
        id: "jobs",
        path: "ui/jobs",
        loader: jobsLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: RoutePlaceholder,
        Component: RoutePlaceholder,
      },
      {
        id: "overview",
        path: "ui/jobs/:id",
        loader: overviewLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: RoutePlaceholder,
        Component: RoutePlaceholder,
      },
      {
        id: "version",
        path: "ui/jobs/:id/versions/:version",
        loader: versionLoader,
        shouldRevalidate: shouldRevalidateMetadata,
        HydrateFallback: RoutePlaceholder,
        Component: RoutePlaceholder,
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
