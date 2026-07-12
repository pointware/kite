const RUNBOOKS = [
  {
    code: "SEV-1",
    title: "Critical customer impact",
    path: "runbooks/sev-1.md",
    summary: "Broad outage, safety event, or irreversible data risk",
  },
  {
    code: "SEV-2",
    title: "Major degradation",
    path: "runbooks/sev-2.md",
    summary: "Material impact with a viable workaround or constrained blast radius",
  },
  {
    code: "SEV-3",
    title: "Contained service issue",
    path: "runbooks/sev-3.md",
    summary: "Limited impact requiring coordinated repair during business hours",
  },
];

const state = {
  activePath: RUNBOOKS[0].path,
  activeSeverity: "ALL",
  query: "",
  resources: new Map(),
};

const elements = {
  contents: document.querySelector("#contents"),
  filters: document.querySelector("#severityFilters"),
  matchCount: document.querySelector("#matchCount"),
  refresh: document.querySelector("#refreshButton"),
  resourceMode: document.querySelector("#resourceMode"),
  runbook: document.querySelector("#runbook"),
  searchForm: document.querySelector("#searchForm"),
  searchInput: document.querySelector("#searchInput"),
  syncDot: document.querySelector("#syncDot"),
  syncStatus: document.querySelector("#syncStatus"),
};

function setSync(mode, message) {
  elements.syncDot.className = `sync-dot ${mode}`;
  elements.syncStatus.textContent = message;
}

async function loadResources() {
  setSync("", "Refreshing field notes");
  const localPreview = window.location.pathname.includes("/dist/");
  const platform = localPreview ? null : await Platform.connect();
  elements.resourceMode.textContent = platform ? "live platform resources" : "local seed resources";
  const resources = await Promise.all(
    RUNBOOKS.map(async (runbook) => {
      if (platform) return [runbook.path, (await platform.resources.get(runbook.path)).value];
      const response = await fetch(`../resources/${runbook.path}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`${runbook.path} returned HTTP ${response.status}`);
      return [runbook.path, await response.text()];
    }),
  );
  state.resources = new Map(resources);
  setSync("ready", `Current · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
  renderNavigation();
  renderRunbook();
}

function visibleRunbooks() {
  const needle = state.query.trim().toLocaleLowerCase();
  return RUNBOOKS.filter((runbook) => {
    const severityMatch = state.activeSeverity === "ALL" || state.activeSeverity === runbook.code;
    const source = state.resources.get(runbook.path) || "";
    const searchMatch = !needle || `${runbook.code} ${runbook.title} ${runbook.summary} ${source}`.toLocaleLowerCase().includes(needle);
    return severityMatch && searchMatch;
  });
}

function renderNavigation() {
  const visible = new Set(visibleRunbooks().map((runbook) => runbook.path));
  elements.contents.replaceChildren(
    ...RUNBOOKS.map((runbook) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.path = runbook.path;
      button.hidden = !visible.has(runbook.path);
      button.setAttribute("aria-current", String(runbook.path === state.activePath));

      const code = document.createElement("span");
      code.className = "nav-code";
      code.textContent = runbook.code;
      const title = document.createElement("span");
      title.className = "nav-title";
      title.textContent = runbook.title;
      button.append(code, title);
      button.addEventListener("click", () => {
        state.activePath = runbook.path;
        renderNavigation();
        renderRunbook();
        elements.runbook.focus();
      });
      return button;
    }),
  );
  elements.matchCount.textContent = `${visible.size} / ${RUNBOOKS.length} plates`;
}

function renderFilters() {
  const filters = ["ALL", ...RUNBOOKS.map((runbook) => runbook.code)];
  elements.filters.replaceChildren(
    ...filters.map((filter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = filter;
      button.setAttribute("aria-pressed", String(filter === state.activeSeverity));
      button.addEventListener("click", () => {
        state.activeSeverity = filter;
        renderFilters();
        renderNavigation();
        selectFirstVisible();
      });
      return button;
    }),
  );
}

function selectFirstVisible() {
  const visible = visibleRunbooks();
  if (!visible.length) {
    const empty = document.createElement("section");
    empty.className = "error-sheet";
    const heading = document.createElement("h2");
    heading.textContent = "No matching field note";
    const guidance = document.createElement("p");
    guidance.textContent = "Clear the search or choose another severity plate.";
    empty.append(heading, guidance);
    elements.runbook.replaceChildren(empty);
    return;
  }
  if (visible.length && !visible.some((runbook) => runbook.path === state.activePath)) {
    state.activePath = visible[0].path;
    renderNavigation();
    renderRunbook();
  }
}

function appendInline(parent, text) {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(cursor, match.index)));
    const token = match[0];
    const element = document.createElement(token.startsWith("**") ? "strong" : "code");
    element.textContent = token.startsWith("**") ? token.slice(2, -2) : token.slice(1, -1);
    parent.append(element);
    cursor = match.index + token.length;
  }
  parent.append(document.createTextNode(text.slice(cursor)));
}

function markdownFragment(source) {
  const fragment = document.createDocumentFragment();
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let list = null;
  let code = null;

  const closeContainers = () => {
    list = null;
    code = null;
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      if (code) {
        code = null;
      } else {
        list = null;
        const pre = document.createElement("pre");
        code = document.createElement("code");
        pre.append(code);
        fragment.append(pre);
      }
      continue;
    }
    if (code) {
      code.textContent += `${line}\n`;
      continue;
    }
    if (!line.trim()) {
      closeContainers();
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      closeContainers();
      const level = Math.min(3, heading[1].length);
      const node = document.createElement(`h${level}`);
      appendInline(node, heading[2]);
      fragment.append(node);
      continue;
    }

    const task = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    const unordered = /^[-*]\s+(.+)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (task || unordered || ordered) {
      const listTag = ordered ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== listTag) {
        list = document.createElement(listTag);
        fragment.append(list);
      }
      const item = document.createElement("li");
      if (task) {
        item.className = "task-item";
        const box = document.createElement("span");
        box.className = "task-box";
        box.setAttribute("aria-hidden", "true");
        box.textContent = task[1].toLowerCase() === "x" ? "×" : "";
        item.append(box);
        appendInline(item, task[2]);
      } else {
        appendInline(item, (ordered || unordered)[1]);
      }
      list.append(item);
      continue;
    }

    closeContainers();
    if (line.startsWith("> ")) {
      const quote = document.createElement("blockquote");
      appendInline(quote, line.slice(2));
      fragment.append(quote);
    } else {
      const paragraph = document.createElement("p");
      appendInline(paragraph, line);
      fragment.append(paragraph);
    }
  }
  return fragment;
}

function renderRunbook() {
  const runbook = RUNBOOKS.find((candidate) => candidate.path === state.activePath);
  if (!runbook || !state.resources.has(runbook.path)) {
    return;
  }

  const header = document.createElement("header");
  header.className = "runbook-header";
  const heading = document.createElement("h2");
  heading.textContent = runbook.title;
  const stamp = document.createElement("span");
  stamp.className = "severity-stamp";
  stamp.textContent = runbook.code;
  header.append(heading, stamp);

  const body = document.createElement("div");
  body.className = "markdown-body";
  const source = state.resources.get(runbook.path).replace(/^#\s+.+\n+/, "");
  body.append(markdownFragment(source));
  elements.runbook.replaceChildren(header, body);
}

function renderError(error) {
  setSync("error", "Resource load failed");
  const errorView = document.querySelector("#errorTemplate").content.cloneNode(true);
  errorView.querySelector(".error-message").textContent = error.message;
  elements.runbook.replaceChildren(errorView);
}

elements.searchForm.addEventListener("submit", (event) => event.preventDefault());
elements.searchInput.addEventListener("input", (event) => {
  state.query = event.target.value;
  renderNavigation();
  selectFirstVisible();
});
elements.refresh.addEventListener("click", () => loadResources().catch(renderError));
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== elements.searchInput) {
    event.preventDefault();
    elements.searchInput.focus();
  }
});

renderFilters();
loadResources().catch(renderError);
