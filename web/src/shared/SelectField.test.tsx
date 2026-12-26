// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SelectField } from "./SelectField";

afterEach(cleanup);

it("provides an accessible name without a visible label and reports changes", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <SelectField
      label="Appearance"
      value="system"
      options={[
        { value: "system", label: "System" },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ]}
      onChange={onChange}
    />,
  );

  expect(screen.queryByText("Appearance")).toBeNull();
  const select = screen.getByRole<HTMLSelectElement>("combobox", {
    name: "Appearance",
  });
  expect(select.value).toBe("system");
  await user.selectOptions(select, "dark");
  expect(onChange).toHaveBeenCalledWith("dark");
});
