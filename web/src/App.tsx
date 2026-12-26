import { useEffect, useRef } from "react";
import {
  Box,
  Breadcrumbs,
  Container,
  CssBaseline,
  Link,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { ThemeProvider, useColorScheme } from "@mui/material/styles";
import {
  Link as RouterLink,
  Outlet,
  RouterProvider,
  useLocation,
} from "react-router";
import { jobUrl, jobsUrl, readRoute, registerUrl } from "./urls";
import { theme } from "./theme";
import { invalidateDependentsResources } from "./resources";
import { BrandMark } from "./shared/BrandMark";
import { NavTabs, NavTabLink } from "./shared/NavigationTabs";
import { SelectField, type SelectOption } from "./shared/SelectField";

type AppRouter = Parameters<typeof RouterProvider>[0]["router"];

const appearanceOptions: SelectOption[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function Appearance() {
  const { mode, setMode } = useColorScheme();
  return (
    <SelectField
      label="Appearance"
      value={mode ?? "system"}
      options={appearanceOptions}
      onChange={(value) => setMode(value as NonNullable<typeof mode>)}
    />
  );
}

export function Shell() {
  const location = useLocation();
  const route = readRoute(location);
  const selection = route && "namespace" in route ? route : undefined;
  const pageTitle = !route
    ? "Page not found"
    : route.page === "register"
      ? "Register job"
      : route.page === "version"
        ? `${route.id} v${route.version}`
        : route.page === "overview"
          ? route.id
          : route.page === "jobs"
            ? "Jobs"
            : "Page not found";
  const heading = useRef<HTMLHeadingElement>(null);
  const namespace = selection?.namespace;
  const pathname = location.pathname;
  const inspectionRoute =
    route?.page === "overview" || route?.page === "version";
  useEffect(() => {
    document.title = pageTitle + " · Nomad Loom";
    heading.current?.focus();
  }, [pageTitle, pathname, namespace]);
  if (route?.page === "redirect") return null;
  return (
    <>
      <Link
        href="#main"
        sx={{
          position: "absolute",
          top: -100,
          left: 8,
          p: 1,
          bgcolor: "background.paper",
          "&:focus": { top: 8, zIndex: 1 },
        }}
      >
        Skip to content
      </Link>
      <Box component="header" sx={{ bgcolor: "background.paper" }}>
        <Container maxWidth="lg">
          <Stack direction="row" sx={{ alignItems: "center", gap: 2, py: 1.5 }}>
            <Link
              component={RouterLink}
              to={jobsUrl()}
              underline="none"
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: 1,
                color: "text.primary",
                "&:hover": { color: "primary.main" },
              }}
            >
              <BrandMark size={40} />
              <Typography
                variant="h6"
                component="span"
                sx={{ fontWeight: 700 }}
              >
                Nomad{" "}
                <Box component="span" sx={{ color: "primary.main" }}>
                  Loom
                </Box>
              </Typography>
            </Link>
            <Box sx={{ flexGrow: 1 }} />
            <Appearance />
          </Stack>
          <NavTabs label="Main">
            <NavTabLink
              to={jobsUrl(selection)}
              current={
                route?.page === "jobs" ||
                route?.page === "overview" ||
                route?.page === "version"
              }
            >
              Jobs
            </NavTabLink>
            <NavTabLink to={registerUrl} current={route?.page === "register"}>
              Register job
            </NavTabLink>
          </NavTabs>
        </Container>
      </Box>
      <Container
        component="main"
        id="main"
        tabIndex={-1}
        maxWidth="lg"
        sx={{ py: inspectionRoute ? 3 : 5 }}
      >
        {route?.page === "overview" || route?.page === "version" ? (
          <Stack spacing={2.5}>
            <Breadcrumbs
              aria-label="Breadcrumb"
              sx={{ "& .MuiBreadcrumbs-ol": { flexWrap: "wrap" } }}
            >
              <Link
                component={RouterLink}
                to={jobsUrl({ namespace: route.namespace, q: route.q })}
                underline="hover"
                color="inherit"
              >
                Jobs
              </Link>
              <Typography
                component="h1"
                variant="h5"
                ref={heading}
                tabIndex={-1}
                sx={{
                  fontWeight: 650,
                  width: "fit-content",
                  maxWidth: "100%",
                }}
              >
                <Link
                  component={RouterLink}
                  to={jobUrl({
                    namespace: route.namespace,
                    id: route.id,
                    q: route.q,
                  })}
                  underline="hover"
                  color="inherit"
                  aria-current={route.page === "overview" ? "page" : undefined}
                >
                  {route.id}
                </Link>
              </Typography>
            </Breadcrumbs>
            <Outlet />
          </Stack>
        ) : (
          <>
            <Typography
              component="h1"
              variant="h1"
              ref={heading}
              tabIndex={-1}
              sx={{
                mt: 1,
                mb: 3,
                width: "fit-content",
                maxWidth: "100%",
              }}
            >
              {pageTitle}
            </Typography>
            <Paper variant="outlined" sx={{ p: 3 }}>
              <Outlet />
            </Paper>
          </>
        )}
      </Container>
    </>
  );
}

export function RoutePlaceholder() {
  const route = readRoute(useLocation());
  return (
    <>
      {route?.page === "jobs" && route.q && (
        <Typography>Search · {route.q}</Typography>
      )}
      <Typography color="text.secondary">
        {route
          ? "This development build supports navigation only. Other registry screens are being built."
          : "Check the address or return to Jobs."}
      </Typography>
    </>
  );
}

export function App({ router }: { router: AppRouter }) {
  useEffect(() => () => invalidateDependentsResources(), []);
  return (
    <ThemeProvider
      theme={theme}
      defaultMode="system"
      modeStorageKey="nomad-loom-mode"
    >
      <CssBaseline enableColorScheme />
      <RouterProvider router={router} useTransitions={false} />
    </ThemeProvider>
  );
}
