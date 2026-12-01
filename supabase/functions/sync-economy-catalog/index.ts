const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": [
    "authorization",
    "apikey",
    "content-type",
    "x-client-info",
    "x-supabase-client-platform",
    "x-supabase-client-platform-version",
    "x-supabase-client-runtime",
    "x-supabase-client-runtime-version",
  ].join(", "),
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const gistApiUrl = "https://api.github.com/gists/704db51fdbbc3d88e45ecfaba3cae1f9";
const gistFileName = "yamikoe_quests_achievements.json";
const syncCooldownMs = 30 * 60 * 1000;
const allowedEvents = new Set(["login", "episode_completed", "favorite_added"]);
const catalogGroups = [
  { key: "daily_quests", category: "daily" },
  { key: "story_quests", category: "story" },
  { key: "achievements", category: "achievement" },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing Supabase environment variable: ${name}`);
  return value;
}

async function responseError(response: Response, action: string): Promise<Error> {
  const detail = (await response.text()).slice(0, 500);
  return new Error(`${action} failed (${response.status}): ${detail}`);
}

async function validateCaller(
  request: Request,
  supabaseUrl: string,
  anonKey: string,
): Promise<boolean> {
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) return false;
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, authorization },
  });
  return response.ok;
}

async function readLastSync(
  supabaseUrl: string,
  serviceRoleKey: string,
): Promise<string | null> {
  const url = new URL(`${supabaseUrl}/rest/v1/economy_catalog_sync`);
  url.searchParams.set("id", "eq.1");
  url.searchParams.set("select", "synced_at");
  const response = await fetch(url, {
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
    },
  });
  if (!response.ok) throw await responseError(response, "Reading catalog sync status");
  const rows = await response.json();
  return Array.isArray(rows) && rows[0] ? rows[0].synced_at : null;
}

function flattenCatalog(source: unknown): Array<Record<string, unknown>> {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("Gist catalog must be a JSON object");
  }
  const catalog = source as Record<string, unknown>;
  if (catalog.version !== 1) throw new Error("Unsupported catalog version");

  const ids = new Set<string>();
  const rows: Array<Record<string, unknown>> = [];
  for (const group of catalogGroups) {
    const items = catalog[group.key];
    if (!Array.isArray(items)) throw new Error(`Catalog field ${group.key} must be an array`);
    for (const [index, item] of items.entries()) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error(`${group.key}[${index}] must be an object`);
      }
      const definition = item as Record<string, unknown>;
      const id = definition.id;
      const title = definition.title;
      const description = definition.description;
      const event = definition.event;
      const target = definition.target;
      const reward = definition.reward;

      if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_]{0,63}$/.test(id) || ids.has(id)) {
        throw new Error(`${group.key}[${index}] has an invalid or duplicate id`);
      }
      if (typeof title !== "string" || title.trim().length < 1 || title.length > 80) {
        throw new Error(`${id} has an invalid title`);
      }
      if (typeof description !== "string" || description.length > 200) {
        throw new Error(`${id} has an invalid description`);
      }
      if (typeof event !== "string" || !allowedEvents.has(event)) {
        throw new Error(`${id} uses an unsupported event`);
      }
      if (typeof target !== "number" || !Number.isSafeInteger(target) || target < 1 || target > 100000) {
        throw new Error(`${id} has an invalid target`);
      }
      if (typeof reward !== "number" || !Number.isSafeInteger(reward) || reward < 0 || reward > 100000) {
        throw new Error(`${id} has an invalid reward`);
      }

      ids.add(id);
      rows.push({
        id,
        category: group.category,
        title: title.trim(),
        description: description.trim(),
        event,
        target,
        reward,
        sort_order: index,
      });
    }
  }
  if (rows.length === 0 || rows.length > 100) {
    throw new Error("Catalog must contain between 1 and 100 entries");
  }
  return rows;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    if (!(await validateCaller(request, supabaseUrl, anonKey))) {
      return jsonResponse({ error: "Authentication required" }, 401);
    }

    const lastSync = await readLastSync(supabaseUrl, serviceRoleKey);
    if (lastSync && Date.now() - new Date(lastSync).getTime() < syncCooldownMs) {
      return jsonResponse({ synced: false, synced_at: lastSync });
    }

    const gistResponse = await fetch(gistApiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "Cache-Control": "no-cache",
        "User-Agent": "Yamikoe-Studio",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!gistResponse.ok) throw await responseError(gistResponse, "Reading the configured Gist");
    const gist = await gistResponse.json();
    const content = gist?.files?.[gistFileName]?.content;
    if (typeof content !== "string") {
      throw new Error(`Gist is missing ${gistFileName}`);
    }

    let rows: Array<Record<string, unknown>>;
    try {
      rows = flattenCatalog(JSON.parse(content));
    } catch (error) {
      throw new Error(`Invalid Gist catalog: ${String(error)}`);
    }

    const syncResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/replace_economy_catalog`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ catalog_items: rows }),
    });
    if (!syncResponse.ok) throw await responseError(syncResponse, "Syncing the economy catalog");
    const syncedAt = await syncResponse.json();
    return jsonResponse({ synced: true, synced_at: syncedAt });
  } catch (error) {
    console.error("[sync-economy-catalog]", error);
    return jsonResponse({ error: String(error instanceof Error ? error.message : error) }, 500);
  }
});
