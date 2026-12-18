import { findSite, parseSites, type SiteConfig } from "./sites";

export interface Env {
  EMAIL: SendEmail;
  // SITES もシークレットも Cloudflare 側で設定するため、型では中身を保証できない
  [name: string]: unknown;
}

interface ContactPayload {
  name?: string;
  email?: string;
  subject?: string;
  message?: string;
  turnstileToken?: string;
}

const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
const SUBJECT_MAX_LENGTH = 200;
const MESSAGE_MAX_LENGTH = 5000;
const TURNSTILE_TOKEN_MAX_LENGTH = 2000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidOptionalString(value: unknown, maxLength: number): boolean {
  return (
    value === undefined ||
    value === "" ||
    (typeof value === "string" && value.length <= maxLength)
  );
}

function isValidMessage(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= 1 &&
    value.length <= MESSAGE_MAX_LENGTH
  );
}

function isValidEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= EMAIL_MAX_LENGTH &&
    EMAIL_PATTERN.test(value)
  );
}

function isValidTurnstileToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= TURNSTILE_TOKEN_MAX_LENGTH
  );
}

function corsHeaders(origin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function jsonResponse(
  data: unknown,
  status: number,
  origin?: string
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(origin ? corsHeaders(origin) : {}),
    },
  });
}

async function verifyTurnstile(
  token: string,
  secret: string
): Promise<boolean> {
  const body = new URLSearchParams({ secret, response: token });

  try {
    const res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { success: boolean };
    return data.success;
  } catch {
    return false;
  }
}

function buildEmailText(
  site: SiteConfig,
  name: string,
  email: string,
  message: string
): string {
  return [
    `${site.label} からお問い合わせがありました。`,
    "",
    "名前:",
    name || "（未記入）",
    "",
    "メールアドレス:",
    email,
    "",
    "お問い合わせ内容:",
    message,
  ].join("\n");
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const sites = parseSites(env.SITES);
    if (!sites) {
      console.error("contact.sites_invalid");
    }
    const site = findSite(sites ?? [], request.headers.get("Origin"));

    if (request.method === "OPTIONS") {
      if (!site) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, {
        status: 204,
        headers: corsHeaders(site.origin),
      });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "method_not_allowed" }, 405, site?.origin);
    }

    const contentType = request.headers.get("Content-Type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return jsonResponse({ error: "invalid_content_type" }, 400, site?.origin);
    }

    if (!site) {
      return jsonResponse({ error: "invalid_origin" }, 403);
    }

    let payload: ContactPayload;
    try {
      payload = await request.json();
    } catch {
      console.log("contact.validation_failed");
      return jsonResponse({ error: "invalid_json" }, 400, site.origin);
    }

    if (typeof payload !== "object" || payload === null) {
      console.log("contact.validation_failed");
      return jsonResponse({ error: "invalid_input" }, 400, site.origin);
    }

    const { name, email, subject, message, turnstileToken } = payload;

    if (
      !isValidOptionalString(name, NAME_MAX_LENGTH) ||
      !isValidEmail(email) ||
      !isValidOptionalString(subject, SUBJECT_MAX_LENGTH) ||
      !isValidMessage(message) ||
      !isValidTurnstileToken(turnstileToken)
    ) {
      console.log("contact.validation_failed");
      return jsonResponse({ error: "invalid_input" }, 400, site.origin);
    }

    const turnstileSecret = env[site.turnstileSecretName];
    const hasTurnstileSecret =
      typeof turnstileSecret === "string" && turnstileSecret !== "";
    if (!hasTurnstileSecret) {
      console.error(
        `contact.turnstile_secret_missing: ${site.turnstileSecretName}`
      );
    }
    const turnstileOk =
      hasTurnstileSecret &&
      (await verifyTurnstile(turnstileToken, turnstileSecret));
    if (!turnstileOk) {
      console.log("contact.turnstile_failed");
      return jsonResponse({ error: "turnstile_failed" }, 403, site.origin);
    }

    const trimmedSubject = subject?.trim().replace(/[\r\n]+/g, " ");
    const mailSubject = trimmedSubject
      ? `[${site.label}] ${trimmedSubject}`
      : `[${site.label}] お問い合わせ`;

    try {
      await env.EMAIL.send({
        to: site.to,
        from: site.from,
        replyTo: email,
        subject: mailSubject,
        text: buildEmailText(site, name?.trim() ?? "", email, message),
      });
    } catch {
      console.log("contact.email_failed");
      return jsonResponse({ error: "email_failed" }, 500, site.origin);
    }

    console.log("contact.success");
    return jsonResponse({ ok: true }, 200, site.origin);
  },
};

export default worker;
