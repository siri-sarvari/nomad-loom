import { expect, type APIRequestContext } from "@playwright/test";
import { test } from "./fixture";

function jobspec(id: string, namespace: string) {
  return `job "${id}" {
  namespace = "${namespace}"
  task "app" { driver = "docker" }
}
`;
}

async function registerVersion(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
) {
  const response = await request.post(origin + "/v1/jobs", {
    data: { jobspec: jobspec(id, namespace) },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { version: number }).version;
}

async function makeDefault(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  version: number,
) {
  const job = await request.get(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}?namespace=${encodeURIComponent(namespace)}`,
  );
  expect(job.ok()).toBe(true);
  const { modify_index } = (await job.json()) as { modify_index: number };
  const update = await request.put(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}/default?namespace=${encodeURIComponent(namespace)}`,
    { data: { version, modify_index } },
  );
  expect(update.status()).toBe(204);
}

test("@focused browses, searches and navigates identical job IDs across namespaces", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await makeDefault(request, loom.origin, "default", "catalog-api", 2);
  await registerVersion(request, loom.origin, "default", "shared");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "shared");
  await registerVersion(request, loom.origin, "dev", "shared");
  await makeDefault(request, loom.origin, "dev", "shared", 2);
  await registerVersion(request, loom.origin, "production", "worker");

  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  const defaultTable = page.getByRole("table", {
    name: "Jobs in namespace default",
  });
  await expect(defaultTable).toBeVisible();
  const defaultCatalog = defaultTable.getByRole("row", { name: /catalog-api/ });
  await expect(defaultCatalog.getByRole("cell").nth(1)).toHaveText("v2");
  await expect(defaultCatalog.getByRole("cell").nth(2)).toHaveText("2");
  const defaultShared = defaultTable.getByRole("row", { name: /shared/ });
  await expect(defaultShared.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(defaultShared.getByRole("cell").nth(2)).toHaveText("1");

  const namespace = page.getByRole("combobox", { name: "Namespace" });
  await expect(namespace).toHaveValue("default");
  await expect(namespace.locator("option")).toHaveText([
    "default",
    "dev",
    "production",
  ]);

  await namespace.selectOption("dev");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  const devTable = page.getByRole("table", {
    name: "Jobs in namespace dev",
  });
  const devShared = devTable.getByRole("row", { name: /shared/ });
  await expect(devShared.getByRole("cell").nth(1)).toHaveText("v2");
  await expect(devShared.getByRole("cell").nth(2)).toHaveText("2");
  const devCatalog = devTable.getByRole("row", { name: /catalog-api/ });
  await expect(devCatalog.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(devCatalog.getByRole("cell").nth(2)).toHaveText("1");

  const search = page.getByRole("searchbox", { name: "Search jobs" });
  await search.fill("shared");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  await expect(devTable.getByRole("link", { name: "shared" })).toBeVisible();
  await expect(devTable.getByRole("link", { name: "catalog-api" })).toHaveCount(
    0,
  );

  await search.fill("missing");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=dev&q=missing",
  );
  await expect(
    page.getByText("No jobs in namespace “dev” match “missing”."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();

  await search.fill("shared");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  const devLink = devTable.getByRole("link", { name: "shared" });
  await expect(devLink).toHaveAttribute(
    "href",
    "/ui/jobs/shared?namespace=dev&q=shared",
  );
  await devLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/shared?namespace=dev&q=shared",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "shared" }),
  ).toBeFocused();
  await expect(page.getByText("Namespace · dev")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(devTable).toBeVisible();
  await expect(search).toHaveValue("shared");
  await expect(namespace).toHaveValue("dev");

  await page.reload();
  await expect(devTable).toBeVisible();
  await expect(search).toHaveValue("shared");
  await expect(namespace).toHaveValue("dev");

  await namespace.selectOption("default");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  await expect(defaultTable).toBeVisible();
  const defaultFilteredShared = defaultTable.getByRole("row", {
    name: /shared/,
  });
  await expect(defaultFilteredShared.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(defaultFilteredShared.getByRole("cell").nth(2)).toHaveText("1");
  await expect(
    defaultTable.getByRole("link", { name: "catalog-api" }),
  ).toHaveCount(0);
  const defaultLink = defaultTable.getByRole("link", { name: "shared" });
  await expect(defaultLink).toHaveAttribute(
    "href",
    "/ui/jobs/shared?namespace=default&q=shared",
  );
  await defaultLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/shared?namespace=default&q=shared",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "shared" }),
  ).toBeFocused();
  await expect(page.getByText("Namespace · default")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  const manual = page.getByRole("textbox", { name: "Enter namespace" });
  await manual.fill("team");
  await manual.press("Enter");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=team&q=shared",
  );
  await expect(
    page.getByText("No jobs are registered in namespace “team”."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Register a job" }),
  ).toHaveAttribute("href", "/ui/register");
});
