const STATUS_LABELS = {
  operational: "정상",
  degraded: "성능 저하",
  maintenance: "점검 중"
};
const STATUS_ORDER = { degraded: 0, maintenance: 1, operational: 2 };

const elements = {
  grid: document.querySelector("#service-grid"),
  loading: document.querySelector("#loading-state"),
  error: document.querySelector("#error-state"),
  errorMessage: document.querySelector("#error-message"),
  empty: document.querySelector("#empty-state"),
  search: document.querySelector("#search-input"),
  team: document.querySelector("#team-filter"),
  status: document.querySelector("#status-filter"),
  count: document.querySelector("#result-count"),
  syncTime: document.querySelector("#sync-time"),
  refresh: document.querySelector("#refresh-button"),
  retry: document.querySelector("#retry-button"),
  dialog: document.querySelector("#service-dialog"),
  dialogClose: document.querySelector("#dialog-close"),
  detailStatus: document.querySelector("#detail-status"),
  detailTitle: document.querySelector("#detail-title"),
  detailDescription: document.querySelector("#detail-description"),
  detailFacts: document.querySelector("#detail-facts"),
  detailLinks: document.querySelector("#detail-links")
};

let services = [];
let returnFocus = null;
let loadSequence = 0;

function textElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function validateServices(value) {
  if (!Array.isArray(value)) throw new Error("services.json 최상위 값은 배열이어야 함.");
  const ids = new Set();
  return value.map((service, index) => {
    if (!service || typeof service !== "object") throw new Error(`${index + 1}번째 서비스 항목이 객체가 아님.`);
    for (const field of ["id", "name", "description", "team", "status"]) {
      if (typeof service[field] !== "string" || !service[field].trim()) {
        throw new Error(`${index + 1}번째 서비스의 ${field} 값이 올바르지 않음.`);
      }
    }
    if (!Object.hasOwn(STATUS_LABELS, service.status)) {
      throw new Error(`${service.name}의 status가 지원 범위를 벗어남.`);
    }
    if (ids.has(service.id)) throw new Error(`중복 서비스 ID: ${service.id}`);
    ids.add(service.id);
    return {
      id: service.id,
      name: service.name,
      description: service.description,
      team: service.team,
      status: service.status,
      tier: typeof service.tier === "string" ? service.tier : "—",
      owner: typeof service.owner === "string" ? service.owner : service.team,
      updatedAt: typeof service.updatedAt === "string" ? service.updatedAt : "",
      protocols: Array.isArray(service.protocols) ? service.protocols.filter((item) => typeof item === "string") : [],
      regions: Array.isArray(service.regions) ? service.regions.filter((item) => typeof item === "string") : [],
      links: service.links && typeof service.links === "object" ? service.links : {}
    };
  });
}

async function loadResourceValue() {
  const requested = new URLSearchParams(location.search).get("resource");
  if (requested) {
    const override = new URL(requested, location.href);
    if (override.origin !== location.origin) throw new Error("로컬 리소스 override는 같은 origin만 허용됨.");
    const response = await fetch(override.href, { cache: "no-store" });
    if (!response.ok) throw new Error(`services.json 조회 실패 (${response.status})`);
    return response.json();
  }

  if (location.pathname.startsWith("/sites/") || location.pathname.startsWith("/drafts/")) {
    return (await (await Platform.connect()).resources.get("services.json")).value;
  }

  const response = await fetch(new URL("../../services.json", import.meta.url), { cache: "no-store" });
  if (!response.ok) throw new Error(`services.json 조회 실패 (${response.status})`);
  return response.json();
}

async function loadServices() {
  const sequence = ++loadSequence;
  setView("loading");
  elements.refresh.disabled = true;
  elements.grid.setAttribute("aria-busy", "true");

  try {
    const nextServices = validateServices(await loadResourceValue());
    if (sequence !== loadSequence) return;
    services = nextServices;
    populateTeams();
    render();
    elements.syncTime.textContent = formatDate(new Date().toISOString());
  } catch (error) {
    if (sequence !== loadSequence) return;
    elements.errorMessage.textContent = error instanceof Error ? error.message : "알 수 없는 리소스 오류.";
    setView("error");
  } finally {
    if (sequence === loadSequence) {
      elements.refresh.disabled = false;
      elements.grid.setAttribute("aria-busy", "false");
    }
  }
}

function populateTeams() {
  const selected = elements.team.value;
  const teams = [...new Set(services.map((service) => service.team))].sort((a, b) => a.localeCompare(b, "ko"));
  while (elements.team.options.length > 1) elements.team.remove(1);
  for (const team of teams) {
    const option = document.createElement("option");
    option.value = team;
    option.textContent = team;
    elements.team.append(option);
  }
  elements.team.value = teams.includes(selected) ? selected : "";
}

function filteredServices() {
  const query = elements.search.value.trim().toLocaleLowerCase("ko");
  const team = elements.team.value;
  const status = elements.status.value;

  return services
    .filter((service) => {
      const haystack = [service.name, service.description, service.team, service.owner, ...service.protocols]
        .join(" ")
        .toLocaleLowerCase("ko");
      return (!query || haystack.includes(query)) &&
        (!team || service.team === team) &&
        (!status || service.status === status);
    })
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name, "ko"));
}

function render() {
  const matches = filteredServices();
  elements.grid.replaceChildren();
  elements.count.textContent = String(matches.length).padStart(2, "0");
  elements.empty.hidden = matches.length !== 0;
  elements.grid.hidden = matches.length === 0;

  matches.forEach((service, index) => {
    const article = document.createElement("article");
    article.className = "service-card";
    article.dataset.status = service.status;
    article.style.setProperty("--delay", `${Math.min(index, 8) * 45}ms`);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "service-open";
    button.setAttribute("aria-label", `${service.name} 상세 보기, 상태 ${STATUS_LABELS[service.status]}`);
    button.addEventListener("click", () => openDetail(service, button));

    const top = textElement("div", "card-top", "");
    top.append(
      textElement("span", "service-id", `SVC—${service.id.toUpperCase()}`),
      statusBadge(service.status)
    );

    const protocols = textElement("div", "protocols", "");
    service.protocols.forEach((protocol) => protocols.append(textElement("span", "", protocol)));
    const footer = textElement("div", "card-footer", "");
    footer.append(protocols, textElement("span", "", "↗"));

    button.append(
      top,
      textElement("h2", "", service.name),
      textElement("p", "", service.description),
      footer
    );
    article.append(button);
    elements.grid.append(article);
  });

  setView("catalog");
}

function statusBadge(status) {
  return textElement("span", `status status-${status}`, STATUS_LABELS[status]);
}

function openDetail(service, trigger) {
  returnFocus = trigger;
  elements.detailStatus.replaceChildren(statusBadge(service.status));
  elements.detailTitle.textContent = service.name;
  elements.detailDescription.textContent = service.description;
  elements.detailFacts.replaceChildren();

  const facts = [
    ["RESPONSIBLE TEAM", service.team],
    ["SERVICE OWNER", service.owner],
    ["CRITICALITY", service.tier],
    ["LAST UPDATED", formatDate(service.updatedAt)],
    ["PROTOCOLS", service.protocols.join(" · ") || "—"],
    ["REGIONS", service.regions.join(" · ") || "—"]
  ];
  for (const [term, description] of facts) {
    const wrapper = textElement("div", "fact", "");
    wrapper.append(textElement("dt", "", term), textElement("dd", "", description));
    elements.detailFacts.append(wrapper);
  }

  elements.detailLinks.replaceChildren();
  const linkLabels = { runbook: "RUNBOOK ↗", dashboard: "DASHBOARD ↗", docs: "DOCS ↗" };
  for (const [key, label] of Object.entries(linkLabels)) {
    const href = safeOperationUrl(service.links[key]);
    if (!href) continue;
    const anchor = textElement("a", "", label);
    anchor.href = href;
    anchor.target = "_blank";
    anchor.rel = "noreferrer";
    elements.detailLinks.append(anchor);
  }
  if (!elements.detailLinks.childElementCount) {
    elements.detailLinks.append(textElement("span", "", "등록된 운영 링크 없음"));
  }

  elements.dialog.showModal();
}

function safeOperationUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value, location.origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "—";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function setView(view) {
  elements.loading.hidden = view !== "loading";
  elements.error.hidden = view !== "error";
  if (view !== "catalog") {
    elements.empty.hidden = true;
    elements.grid.hidden = true;
  }
}

elements.search.addEventListener("input", render);
elements.team.addEventListener("change", render);
elements.status.addEventListener("change", render);
elements.refresh.addEventListener("click", loadServices);
elements.retry.addEventListener("click", loadServices);
elements.dialogClose.addEventListener("click", () => elements.dialog.close());
elements.dialog.addEventListener("click", (event) => {
  if (event.target === elements.dialog) elements.dialog.close();
});
elements.dialog.addEventListener("close", () => {
  returnFocus?.focus();
  returnFocus = null;
});
document.querySelector("#footer-year").textContent = String(new Date().getFullYear());

loadServices();
