import { describe, expect, it } from "vitest";
import {
  SYSTEM_MESSAGE_TONES,
  systemMessageTone,
  validateSystemMessage,
} from "./system-message";

describe("systemMessageTone", () => {
  it("keeps a known tone and falls back to blue", () => {
    expect(systemMessageTone("warning")).toBe("warning");
    expect(systemMessageTone("purple")).toBe("info");
    expect(systemMessageTone("")).toBe("info");
  });
});

describe("validateSystemMessage", () => {
  it("accepts no message and each of the four colors", () => {
    expect(validateSystemMessage("", "info", "group message")).toBeNull();
    for (const tone of SYSTEM_MESSAGE_TONES) {
      expect(validateSystemMessage("Closed Friday.", tone, "group message")).toBeNull();
    }
  });

  it("refuses text past the limit, naming the message", () => {
    expect(validateSystemMessage("x".repeat(1000), "info", "group message")).toBeNull();
    expect(validateSystemMessage("x".repeat(1001), "info", "group message")).toBe(
      "Keep the group message under 1000 characters.",
    );
  });

  it("refuses an unknown color", () => {
    expect(validateSystemMessage("Hi", "purple", "system message")).toBe(
      "Pick a color for the system message.",
    );
  });
});
