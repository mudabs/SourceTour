/**
 * Invented records for the Canvas comparison states, and the API answers made
 * from them. Only the capture script's own browser ever sees these: nothing in
 * `src` imports this folder (canvas-states.test.ts checks it).
 */
import type { DiagramGraph } from "~/features/diagram/graph";
import type {
  DiagramKindRecord,
  DiagramKindResponse,
} from "~/features/diagram/kinds";
import type { DiagramStateResponse } from "~/features/diagram/types";
import { compileDiagramGraph } from "~/server/generate/graph";

const OWNER = "canvas-sample";
export const PUBLIC_REPO = `${OWNER}/atlas`;
export const PRIVATE_REPO = `${OWNER}/vault`;
export const FAILING_REPO = `${OWNER}/broken`;

const AT = "2026-12-01T09:00:00.000Z";
const REF = "0".repeat(40);
const file = (path: string) => ({
  path,
  url: `https://github.com/${PUBLIC_REPO}/blob/${REF}/${path}`,
});

const GROUPS = [
  ["web", "Web app"],
  ["api", "Order service"],
  ["data", "Storage"],
] as const;
// id, label, group, file
const NODES = [
  ["visitor", "Visitor", null, null],
  ["shop_page", "Shop page", "web", "src/pages/shop.tsx"],
  ["basket", "Basket", "web", "src/state/basket.ts"],
  ["order_client", "Order client", "web", "src/api/orders.ts"],
  ["order_route", "Order route", "api", "server/routes/orders.ts"],
  ["pricing", "Pricing rules", "api", "server/pricing.ts"],
  ["stock_check", "Stock check", "api", "server/stock.ts"],
  ["order_store", "Order store", "data", "server/db/orders.ts"],
  ["stock_table", "Stock table", "data", "server/db/stock.ts"],
  ["mail_service", "Mail service", null, null],
] as const;
const EDGES = [
  ["visitor", "shop_page", "opens shop"],
  ["shop_page", "basket", "adds items"],
  ["basket", "order_client", "checks out"],
  ["order_client", "order_route", "sends order"],
  ["order_route", "pricing", "prices items"],
  ["order_route", "stock_check", "reserves stock"],
  ["order_route", "order_store", "saves order"],
  ["stock_check", "stock_table", "reads stock"],
  ["order_route", "mail_service", "sends receipt"],
] as const;

const graph: DiagramGraph = {
  groups: GROUPS.map(([id, label]) => ({ id, label, description: null })),
  nodes: NODES.map(([id, label, groupId, path]) => ({
    id,
    label,
    type: groupId ? "module" : "external",
    description: null,
    groupId,
    path,
    shape: groupId === "data" ? "database" : groupId ? "box" : "circle",
  })),
  edges: EDGES.map(([from, to, label]) => ({
    from,
    to,
    label,
    description: null,
    style: "solid",
  })),
};

/** Compiled by the app's own compiler, as a generated map would be. */
function savedMap(repository: string): DiagramStateResponse {
  const [username = "", repo = ""] = repository.split("/");
  return {
    diagram: compileDiagramGraph({ graph, username, repo, branch: REF }),
    explanation: "",
    graph,
    latestSessionAudit: null,
    lastSuccessfulAt: AT,
    visibility: repository === PRIVATE_REPO ? "private" : "public",
  };
}

const STORY = {
  summary:
    "Atlas is an invented shop used for screenshots. A visitor fills a basket, and the order service prices, checks and saves the order.",
  ref: REF,
  steps: [
    ["Open the shop", "The shop page lists what can be bought.", "shop_page"],
    ["Fill the basket", "The basket keeps the chosen items.", "basket"],
    ["Place the order", "The order route receives it.", "order_route"],
    ["Pay and be told", "", "order_client", "mail_service"],
    // About a part the map does not have.
    ["Pack the parcel", "The packing robot is not on the map.", "robot"],
  ].map(([title = "", text = "", id = "", also]) => ({
    title,
    text:
      text ||
      "The browser sends the order and waits for the answer. At the same time the mail service, which is outside the shop, sends the visitor a receipt with every line of the order, its price and the address it goes to. Both of these happen far apart on the map, so this step shows two parts at once.",
    nodeIds: also ? [id, also] : [id],
    evidence: NODES.flatMap((node) =>
      node[0] === id && node[3] ? [file(node[3])] : [],
    ),
  })),
  parts: {
    basket: {
      text: "Keeps the chosen items until checkout.",
      grounded: true,
      evidence: [file("src/state/basket.ts")],
    },
  },
};

// Dense on purpose: 20 types, each with its fields and the types they use.
const TYPES: Record<string, string> = {
  Order: "id:string lines:OrderLine[] customer:Customer payment:Payment",
  OrderLine: "product:Product quantity:number price:Money",
  Customer: "id:string name:string address:Address",
  Address: "street:string city:string country:Country",
  Country: "code:string region:Region",
  Region: "name:string rate:TaxRate",
  TaxRate: "percent:number since:string",
  Product: "sku:string title:string price:Money stock:StockLevel",
  Money: "amount:number currency:Currency",
  Currency: "code:string digits:number",
  StockLevel: "available:number warehouse:Warehouse",
  Warehouse: "id:string address:Address",
  Payment: "method:PaymentMethod total:Money status:string",
  PaymentMethod: "kind:string label:string",
  Basket: "lines:OrderLine[] discount:Discount",
  Discount: "code:string amount:Money rule:DiscountRule",
  DiscountRule: "minimum:Money region:Region",
  Shipment: "order:Order carrier:Carrier parcel:Parcel",
  Carrier: "name:string regions:Region[]",
  Parcel: "weight:number from:Warehouse to:Address",
};

function record(
  kind: string,
  rest: Pick<DiagramKindRecord, "mermaid" | "summary"> &
    Partial<DiagramKindRecord>,
): DiagramKindRecord {
  return {
    kind,
    version: 1,
    repository: PUBLIC_REPO,
    diagramGeneratedAt: AT,
    generatedAt: AT,
    ref: REF,
    model: null,
    evidence: {},
    ...rest,
  };
}

function classRecord() {
  const names = Object.keys(TYPES);
  const id = (name: string) => `c${names.indexOf(name)}`;
  const boxes: string[] = [];
  const uses: string[] = [];
  const parts: DiagramKindRecord["parts"] = {};
  const evidence: DiagramKindRecord["evidence"] = {};
  for (const [name, text] of Object.entries(TYPES)) {
    const fields = text.split(" ").map((field) => field.split(":"));
    boxes.push(
      `  class ${id(name)}["${name}"] {`,
      "    <<interface>>",
      ...fields.map(([field, type]) => `    +${field} ${type}`),
      "  }",
    );
    for (const [field, type = ""] of fields) {
      const used = type.replace("[]", "");
      if (names.includes(used))
        uses.push(`  ${id(name)} --> ${id(used)} : ${field}`);
    }
    parts[id(name)] = {
      title: name,
      lines: ["Kind: interface", ...fields.map((field) => field.join(": "))],
    };
    evidence[id(name)] = [file("src/types.ts")];
  }
  return record("class", {
    mermaid: ["classDiagram", "  direction TB", ...boxes, ...uses].join("\n"),
    summary: `Shows ${names.length} invented types from one file.`,
    parts,
    evidence,
  });
}

function sequenceRecord() {
  const used = ["shop_page", "order_client", "order_route", "order_store"];
  const label = (id: string) => NODES.find(([node]) => node === id)![1];
  // from, to, text, cited file (null draws it dashed)
  const messages = [
    ["shop_page", "order_client", "check out", "src/pages/shop.tsx"],
    ["order_client", "order_route", "send order", "src/api/orders.ts"],
    ["order_route", "order_store", "save order", "server/routes/orders.ts"],
    ["order_route", "order_client", "confirm order", null],
  ] as const;
  return record("sequence", {
    mermaid: [
      "sequenceDiagram",
      "  title Placing an order",
      ...used.map((id) => `  participant n_${id} as ${label(id)}`),
      ...messages.map(
        ([from, to, text, cited]) =>
          `  n_${from}${cited ? "->>" : "-->>"}n_${to}: ${text}${cited ? "" : " (not source-cited)"}`,
      ),
    ].join("\n"),
    model: "sample",
    summary:
      'Shows "Placing an order": 4 invented messages between 4 parts of the map.',
    parts: Object.fromEntries(
      messages.map(([from, to, text, cited], index) => [
        `m${index + 1}`,
        {
          title: `${index + 1}. ${label(from)} → ${label(to)}: ${text}`,
          lines: [
            cited
              ? `Source-cited: ${cited}.`
              : "Not source-cited: it cites no file.",
          ],
        },
      ]),
    ),
    evidence: Object.fromEntries(
      messages.flatMap(([, , , cited], index) =>
        cited ? [[`m${index + 1}`, [file(cited)]]] : [],
      ),
    ),
  });
}

/** The map's groups and connections as src/server/diagram-kinds draws them. */
function containerRecord() {
  const box = ([id, label, group]: (typeof NODES)[number]) => {
    const text = `${label}<br/>[Container]`;
    return group === "data" ? `n_${id}[("${text}")]` : `n_${id}["${text}"]`;
  };
  return record("c4-container", {
    mermaid: [
      "flowchart TD",
      `  subgraph system["${PUBLIC_REPO}<br/>[Software system]"]`,
      ...GROUPS.flatMap(([id, name]) => [
        `    subgraph b_${id}["${name}"]`,
        ...NODES.filter((node) => node[2] === id).map(box),
        "    end",
        `    style b_${id} stroke-dasharray:6 4`,
      ]),
      "  end",
      ...NODES.filter((node) => !node[2]).map(box),
      ...EDGES.map(
        ([from, to, label]) => `  n_${from} -->|"${label}"| n_${to}`,
      ),
    ].join("\n"),
    summary: "The parts of the map inside and outside the system.",
  });
}

function kindAnswer(kind: unknown): DiagramKindResponse {
  switch (kind) {
    case "c4-container":
      return { status: "ready", stale: false, record: containerRecord() };
    case "class":
      return { status: "ready", stale: false, record: classRecord() };
    case "sequence":
      return { status: "ready", stale: false, record: sequenceRecord() };
    case "imports":
      return {
        status: "ready",
        stale: true,
        record: record("imports", {
          mermaid:
            'flowchart TD\n  f0["shop.tsx"] --> f1["basket.ts"]\n  f1 --> f2["orders.ts"]',
          summary: "2 of the 3 files read import one another.",
        }),
      };
    case "use-case":
      return {
        status: "unavailable",
        story: "missing",
        reason:
          "This diagram starts from the map's story, and the map has no story yet.",
      };
    case "erd":
      return {
        status: "unavailable",
        reason: "No database schema was found.",
      };
    default:
      return { status: "missing" };
  }
}

export interface Answer {
  status: number;
  body: unknown;
}

/** An answer that never comes, so a run stays in progress for its picture. */
export const HELD: Answer = { status: 0, body: null };

/** What making a type gets: one is held, one asks for the story, one fails. */
function makeAnswer(kind: unknown): Answer | null {
  switch (kind) {
    case "activity":
    case "imports":
      return HELD;
    case "deployment":
      return {
        status: 502,
        body: {
          error: "The diagram could not be made right now. Please try again.",
        },
      };
    default:
      return null;
  }
}

/**
 * What a sample repository's API request gets, or null when there is no sample
 * for it: the caller must then refuse the request, never pass it on.
 */
export function answer(url: URL, postData = "{}"): Answer | null {
  const body = JSON.parse(postData) as Record<string, unknown>;
  const ok = (value: unknown): Answer => ({ status: 200, body: value });
  const repository = `${String(body.username)}/${String(body.repo)}`;
  switch (url.pathname) {
    case "/api/credentials":
      return body.action === "status"
        ? ok({
            ok: true,
            credentials: {
              openaiApiKeyConfigured: false,
              githubPatConfigured: false,
              githubAppConnected: false,
            },
          })
        : null;
    case "/api/diagram-state":
      if (repository === PUBLIC_REPO || repository === PRIVATE_REPO)
        return ok(savedMap(repository));
      return repository === FAILING_REPO
        ? ok({
            diagram: null,
            explanation: null,
            graph: null,
            latestSessionAudit: null,
            lastSuccessfulAt: null,
          } satisfies DiagramStateResponse)
        : null;
    case "/api/diagram-preview": {
      const asked = `${url.searchParams.get("username")}/${url.searchParams.get("repo")}`;
      // As in the app, a private diagram is never found here.
      return asked === PUBLIC_REPO
        ? ok({ lastSuccessfulAt: AT })
        : { status: 404, body: { error: "Not found." } };
    }
    case "/api/story":
      if (body.action !== "read")
        return repository === PUBLIC_REPO ? HELD : null;
      return ok(
        repository === PUBLIC_REPO
          ? { status: "ready", story: STORY }
          : { status: "missing" },
      );
    case "/api/diagram-kind":
      return body.action === "read"
        ? ok(kindAnswer(body.kind))
        : makeAnswer(body.kind);
    case "/api/generate/stream":
      return repository === FAILING_REPO
        ? {
            status: 500,
            body: {
              error: "Sample failure: the diagram could not be generated.",
              error_code: "SAMPLE_FAILURE",
            },
          }
        : null;
    case "/api/generate/cancel":
      return ok({});
    default:
      return null;
  }
}
