import { describe, expect, it } from "vitest";
import { friendlyAuthError } from "./authErrors";

describe("friendlyAuthError", () => {
  it.each([
    [{ code: "invalid_credentials", message: "Invalid login credentials" }, /Incorrect email or password/],
    [{ message: "Email not confirmed" }, /Confirm your email/],
    [{ code: "user_already_exists", message: "User already registered" }, /already exists/],
    [{ code: "over_email_send_rate_limit", message: "email rate limit exceeded" }, /Too many emails/],
    [{ message: "Failed to fetch" }, /Could not reach/],
  ])("rewords %j", (err, expected) => {
    expect(friendlyAuthError(err)).toMatch(expected);
  });

  it("passes other messages through and never returns an empty string", () => {
    expect(friendlyAuthError({ message: "Password should contain a digit" })).toBe("Password should contain a digit");
    expect(friendlyAuthError(null)).toBe("Something went wrong.");
  });
});
