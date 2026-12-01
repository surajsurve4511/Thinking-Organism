// Auto-compiled by Morphic Engine
// Tool: secure_url_cleaner
// Description: Normalize website URLs: strip trailing slashes, enforce https protocol, handle messy inputs.
// Compiled at: 2026-10-19T12:48:37.433Z

async function execute(input) {
  let value = input;

  if (value && typeof value === "object") {
    value = value.url ?? value.website ?? value.value ?? "";
  }

  if (value == null) return "";

  value = String(value).trim();
  if (!value) return "";

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }

  value = value.replace(/^https?\s*:\s*[\\/]+/i, "");
  value = value.replace(/^\/\/+/, "");

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    value = value.replace(/^[a-z][a-z\d+.-]*:\/\/+/i, "");
  }

  try {
    const url = new URL("https://" + value);
    if (!url.hostname) return "";

    let pathname = url.pathname.replace(/\/+$/, "");
    const auth = url.username
      ? `${url.username}${url.password ? `:${url.password}` : ""}@`
      : "";

    return `https://${auth}${url.host}${pathname}${url.search}${url.hash}`;
  } catch {
    return "";
  }
}

export { execute };