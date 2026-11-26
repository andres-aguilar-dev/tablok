import { afterEach, describe, expect, it, vi } from "vitest";

import { PASSWORD_REQUIRED } from "./api";
import { usePasswordRequest, withPassword } from "./queries";

/** Answers the pending password prompt (as PasswordPrompt does) */
function answer(ok: boolean) {
  const request = usePasswordRequest.getState().request;
  if (!request) throw new Error("No password prompt is open");
  request.resolve(ok);
}

/** Lets the awaited promises settle */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  usePasswordRequest.getState().request?.resolve(false);
});

describe("withPassword", () => {
  it("returns the result without prompting when no password is needed", async () => {
    await expect(withPassword("pg", async () => 7)).resolves.toBe(7);
    expect(usePasswordRequest.getState().request).toBeNull();
  });

  it("rethrows other errors without prompting", async () => {
    await expect(withPassword("pg", () => Promise.reject("syntax error"))).rejects.toBe("syntax error");
    expect(usePasswordRequest.getState().request).toBeNull();
  });

  it("prompts for the password and retries once it is entered", async () => {
    const fn = vi.fn().mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce(["db1"]);
    const result = withPassword("pg", fn);
    await flush();
    expect(usePasswordRequest.getState().request?.connectionId).toBe("pg");

    answer(true);
    await expect(result).resolves.toEqual(["db1"]);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(usePasswordRequest.getState().request).toBeNull();
  });

  it("fails without retrying when the prompt is cancelled", async () => {
    const fn = vi.fn().mockRejectedValue(PASSWORD_REQUIRED);
    const result = withPassword("pg", fn);
    await flush();
    answer(false);
    await expect(result).rejects.toThrow("A password is required to connect");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("shares one prompt between concurrent queries on the same connection", async () => {
    const first = vi.fn().mockRejectedValueOnce(new Error(PASSWORD_REQUIRED)).mockResolvedValueOnce("a");
    const second = vi.fn().mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce("b");
    const results = Promise.all([withPassword("pg", first), withPassword("pg", second)]);
    await flush();

    answer(true);
    await expect(results).resolves.toEqual(["a", "b"]);
    expect(usePasswordRequest.getState().request).toBeNull();
  });

  it("queues prompts for different connections instead of dropping the first", async () => {
    const pg = vi.fn().mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce("pg");
    const ms = vi.fn().mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce("ms");
    const first = withPassword("pg", pg);
    const second = withPassword("ms", ms);
    await flush();

    expect(usePasswordRequest.getState().request?.connectionId).toBe("pg");
    answer(true);
    await expect(first).resolves.toBe("pg");
    await flush();

    expect(usePasswordRequest.getState().request?.connectionId).toBe("ms");
    answer(true);
    await expect(second).resolves.toBe("ms");
    expect(usePasswordRequest.getState().request).toBeNull();
  });

  it("asks again on a later failure", async () => {
    const fn = vi.fn().mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce(1);
    const first = withPassword("pg", fn);
    await flush();
    answer(true);
    await first;

    fn.mockRejectedValueOnce(PASSWORD_REQUIRED).mockResolvedValueOnce(2);
    const second = withPassword("pg", fn);
    await flush();
    expect(usePasswordRequest.getState().request?.connectionId).toBe("pg");
    answer(true);
    await expect(second).resolves.toBe(2);
  });
});
