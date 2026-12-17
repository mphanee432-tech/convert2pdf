import { describe, expect, it } from "vitest";
import { isTrustedChatGPTOrigin } from "../../src/adapters/chatgpt/static";

describe("ADR 079/082 URL-path-independent ChatGPT origin verification", () => {
  it("accepts only the exact https://chatgpt.com origin without credentials across any pathname", () => {
    expect(isTrustedChatGPTOrigin("https://chatgpt.com/c/conv-123")).toBe(true);
    expect(
      isTrustedChatGPTOrigin(
        "https://chatgpt.com/g/g-p-67ab12cd-my_project/c/conv-123",
      ),
    ).toBe(true);
    expect(
      isTrustedChatGPTOrigin("https://chatgpt.com/g/g-abc123-my-gpt"),
    ).toBe(true);
    expect(
      isTrustedChatGPTOrigin(
        "https://chatgpt.com/g/g-abc123-my-gpt/c/conv-123",
      ),
    ).toBe(true);
    expect(isTrustedChatGPTOrigin("https://chatgpt.com/uc/67f12345-abcd")).toBe(
      true,
    );
    expect(isTrustedChatGPTOrigin("https://chatgpt.com/share/abc-123")).toBe(
      true,
    );
    expect(
      isTrustedChatGPTOrigin("https://chatgpt.com/unfamiliar/thread/42"),
    ).toBe(true);
    expect(isTrustedChatGPTOrigin("https://chatgpt.com/")).toBe(true);

    // Untrusted origins, protocols, ports, credentials, and invalid URLs rejected
    expect(isTrustedChatGPTOrigin("https://chat.openai.com/c/123")).toBe(false);
    expect(
      isTrustedChatGPTOrigin("https://chatgpt.com.example.test/uc/123"),
    ).toBe(false);
    expect(
      isTrustedChatGPTOrigin("https://example.test/chatgpt.com/c/123"),
    ).toBe(false);
    expect(isTrustedChatGPTOrigin("http://chatgpt.com/c/123")).toBe(false);
    expect(isTrustedChatGPTOrigin("https://chatgpt.com:8443/c/123")).toBe(
      false,
    );
    expect(isTrustedChatGPTOrigin("https://user:pass@chatgpt.com/c/123")).toBe(
      false,
    );
    expect(isTrustedChatGPTOrigin("chrome://extensions")).toBe(false);
    expect(isTrustedChatGPTOrigin("about:blank")).toBe(false);
    expect(isTrustedChatGPTOrigin(undefined)).toBe(false);
    expect(isTrustedChatGPTOrigin("")).toBe(false);
  });
});
