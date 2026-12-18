export interface SiteConfig {
  origin: string;
  /** 件名と本文に入るサイト名 */
  label: string;
  to: string;
  from: string;
  turnstileSecretName: string;
}

const SITE_KEYS = [
  "origin",
  "label",
  "to",
  "from",
  "turnstileSecretName",
] as const satisfies readonly (keyof SiteConfig)[];

function isSiteConfig(value: unknown): value is SiteConfig {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return SITE_KEYS.every(
    (key) => typeof record[key] === "string" && record[key] !== ""
  );
}

/**
 * ダッシュボードの JSON 型の変数なら配列、シークレットや .dev.vars なら JSON 文字列で届く。
 * 設定が壊れているときは 1 件も受け付けない（一部だけ動くと設定ミスに気づきにくいため）。
 */
export function parseSites(raw: unknown): SiteConfig[] | undefined {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(value) || !value.every(isSiteConfig)) return undefined;
  return value;
}

export function findSite(
  sites: readonly SiteConfig[],
  origin: string | null
): SiteConfig | undefined {
  return sites.find((site) => site.origin === origin);
}
