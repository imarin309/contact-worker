import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";

const siteA = {
  origin: "https://a.example",
  label: "a.example",
  to: "to@a.example",
  from: "from@a.example",
  turnstileSecretName: "SECRET_A",
};
const siteB = {
  origin: "https://b.example",
  label: "b.example",
  to: "to@b.example",
  from: "from@b.example",
  turnstileSecretName: "SECRET_B",
};

const validPayload = {
  name: "山田",
  email: "user@example.com",
  subject: "質問",
  message: "こんにちは",
  turnstileToken: "token",
};

const send = vi.fn();
const siteverify = vi.fn<typeof fetch>();

function createEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    EMAIL: { send } as unknown as SendEmail,
    SITES: [siteA, siteB],
    SECRET_A: "secret-a",
    SECRET_B: "secret-b",
    ...overrides,
  };
}

interface PostOptions {
  origin?: string;
  contentType?: string;
  env?: Env;
}

function postRaw(
  body: string,
  {
    origin = siteA.origin,
    contentType = "application/json",
    env = createEnv(),
  }: PostOptions = {}
): Promise<Response> {
  return worker.fetch(
    new Request("https://api.example", {
      method: "POST",
      headers: { "Content-Type": contentType, Origin: origin },
      body,
    }),
    env
  );
}

function post(
  overrides: Record<string, unknown> = {},
  options?: PostOptions
): Promise<Response> {
  return postRaw(JSON.stringify({ ...validPayload, ...overrides }), options);
}

async function expectRejected(
  response: Response,
  status: number,
  error: string
): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
  expect(send).not.toHaveBeenCalled();
}

beforeEach(() => {
  send.mockReset().mockResolvedValue(undefined);
  siteverify
    .mockReset()
    .mockImplementation(async () => Response.json({ success: true }));
  vi.stubGlobal("fetch", siteverify);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("送信に成功する場合", () => {
  it.each([
    [siteA, "secret-a"],
    [siteB, "secret-b"],
  ])("$origin の設定で検証して送る", async (site, secret) => {
    const response = await post({}, { origin: site.origin });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      site.origin
    );

    const verifyBody = siteverify.mock.calls[0]?.[1]?.body as URLSearchParams;
    expect(Object.fromEntries(verifyBody)).toEqual({
      secret,
      response: "token",
    });

    expect(send).toHaveBeenCalledExactlyOnceWith({
      to: site.to,
      from: site.from,
      replyTo: "user@example.com",
      subject: `[${site.label}] 質問`,
      text: expect.stringContaining("こんにちは"),
    });
  });

  it("名前と件名は省略できる", async () => {
    const response = await post({ name: undefined, subject: undefined });

    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "[a.example] お問い合わせ",
        text: expect.stringContaining("（未記入）"),
      })
    );
  });

  it("件名の改行を取り除く", async () => {
    await post({ subject: "件名\r\nBcc: evil@example.com" });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "[a.example] 件名 Bcc: evil@example.com",
      })
    );
  });

  it("上限ちょうどの長さを受け付ける", async () => {
    const response = await post({
      name: "a".repeat(100),
      email: `${"a".repeat(242)}@example.com`,
      subject: "a".repeat(200),
      message: "a".repeat(5000),
      turnstileToken: "a".repeat(2000),
    });

    expect(response.status).toBe(200);
  });
});

describe("リクエストの拒否", () => {
  it("POST と OPTIONS 以外は 405", async () => {
    const response = await worker.fetch(
      new Request("https://api.example", {
        headers: { Origin: siteA.origin },
      }),
      createEnv()
    );
    await expectRejected(response, 405, "method_not_allowed");
  });

  it("Content-Type が JSON でなければ 400", async () => {
    await expectRejected(
      await post({}, { contentType: "text/plain" }),
      400,
      "invalid_content_type"
    );
  });

  it("登録されていない Origin は 403 で、CORS を許可しない", async () => {
    const response = await post({}, { origin: "https://evil.example" });

    expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
    await expectRejected(response, 403, "invalid_origin");
  });

  it("SITES が壊れていれば、どのサイトも受け付けずログに残す", async () => {
    await expectRejected(
      await post({}, { env: createEnv({ SITES: "[{" }) }),
      403,
      "invalid_origin"
    );
    expect(console.error).toHaveBeenCalledWith("contact.sites_invalid");
  });

  it("JSON として読めなければ 400", async () => {
    await expectRejected(await postRaw("{"), 400, "invalid_json");
  });

  it.each([
    ["ボディが null", "null"],
    ["ボディが文字列", '"text"'],
  ])("%s なら 400", async (_, body) => {
    await expectRejected(await postRaw(body), 400, "invalid_input");
  });

  it.each([
    ["name が長すぎる", { name: "a".repeat(101) }],
    ["name が文字列でない", { name: 1 }],
    ["email がない", { email: undefined }],
    ["email の形式が違う", { email: "user@example" }],
    ["email に改行がある", { email: "user@example.com\nBcc: a@b.example" }],
    ["email が長すぎる", { email: `${"a".repeat(243)}@example.com` }],
    ["subject が長すぎる", { subject: "a".repeat(201) }],
    ["message がない", { message: undefined }],
    ["message が空白だけ", { message: " \n　" }],
    ["message が長すぎる", { message: "a".repeat(5001) }],
    ["turnstileToken が空", { turnstileToken: "" }],
    ["turnstileToken が長すぎる", { turnstileToken: "a".repeat(2001) }],
  ])("%s なら 400", async (_, overrides) => {
    await expectRejected(await post(overrides), 400, "invalid_input");
    expect(siteverify).not.toHaveBeenCalled();
  });
});

describe("Turnstile の検証", () => {
  it.each<[string, () => Promise<Response>]>([
    ["検証に失敗", async () => Response.json({ success: false })],
    [
      "検証先がエラーを返す",
      async () => Response.json({ success: true }, { status: 500 }),
    ],
    ["検証先に接続できない", () => Promise.reject(new Error("network"))],
  ])("%s なら 403 で送信しない", async (_, respond) => {
    siteverify.mockImplementation(respond);
    await expectRejected(await post(), 403, "turnstile_failed");
  });

  it.each([undefined, ""])(
    "シークレットが %j なら、検証せずに 403 を返してログに残す",
    async (secret) => {
      await expectRejected(
        await post({}, { env: createEnv({ SECRET_A: secret }) }),
        403,
        "turnstile_failed"
      );
      expect(siteverify).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(
        "contact.turnstile_secret_missing: SECRET_A"
      );
    }
  );
});

it("メール送信に失敗したら 500", async () => {
  send.mockRejectedValue(new Error("send failed"));

  const response = await post();

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "email_failed" });
});

describe("OPTIONS", () => {
  function preflight(origin: string): Promise<Response> {
    return worker.fetch(
      new Request("https://api.example", {
        method: "OPTIONS",
        headers: { Origin: origin },
      }),
      createEnv()
    );
  }

  it("登録済みの Origin には 204 で CORS を許可する", async () => {
    const response = await preflight(siteB.origin);

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      siteB.origin
    );
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe(
      "POST, OPTIONS"
    );
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
      "Content-Type"
    );
  });

  it("登録されていない Origin には 403", async () => {
    const response = await preflight("https://evil.example");

    expect(response.status).toBe(403);
    expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  });
});
