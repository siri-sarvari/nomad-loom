// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRetryFocus } from "./useRetryFocus";

function Probe({ pending }: { pending: boolean }) {
  const [region, beginRetry] = useRetryFocus(pending);
  return (
    <>
      <div ref={region} tabIndex={-1} role="region" aria-label="Retried">
        Result
      </div>
      <button onClick={beginRetry}>Retry</button>
    </>
  );
}

afterEach(cleanup);

it("focuses the region once a marked retry settles and not on later updates", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Probe pending={false} />);
  const region = screen.getByRole("region", { name: "Retried" });
  const retry = screen.getByRole("button", { name: "Retry" });
  expect(document.activeElement).not.toBe(region);

  await user.click(retry);
  rerender(<Probe pending={true} />);
  expect(document.activeElement).toBe(retry);
  rerender(<Probe pending={false} />);
  expect(document.activeElement).toBe(region);

  retry.focus();
  rerender(<Probe pending={true} />);
  rerender(<Probe pending={false} />);
  expect(document.activeElement).toBe(retry);
});

it("does not move focus when pending settles without a retry", () => {
  const { rerender } = render(<Probe pending={true} />);
  const region = screen.getByRole("region", { name: "Retried" });
  rerender(<Probe pending={false} />);
  expect(document.activeElement).not.toBe(region);
});
